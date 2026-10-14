import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import {
  appError,
  e164Schema,
  engineCallRequestSchema,
  engineWebCallRequestSchema,
  err,
  httpStatusForError,
  isTerminalStatus,
  ok,
  transferModes,
  type AppError,
  type EngineCallResponse,
  type EngineWebCallResponse,
  type Result,
} from "@voxai/core";
import {
  matchMediaStreamPath,
  matchTelephonyWebhookPath,
  mediaStreamUrl,
  plivoTransferPath,
  plivoTransferXml,
  telephonyFor,
  telephonyWebhookUrl,
} from "@voxai/providers";
import { getCredential } from "@voxai/db";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { attachMedia, type CallManager } from "../calls/manager.js";
import { providersForCall } from "../conversation/providers.js";
import type { Env } from "../env.js";
import { log, logError, redactUrl } from "../log.js";
import { bridgeMediaSocket } from "../media/socket.js";
import {
  isInternalCaller,
  issueMediaToken,
  verifyMediaToken,
  WEB_CALL_TOKEN_TTL_MS,
} from "../secrets.js";
import { loadPinnedVersion, resolveCurrentVersion } from "../store/agent.js";
import {
  applyProviderStatus,
  attachProviderCallId,
  attachRecording,
  createInboundCall,
  createOutboundCall,
  createWebCall,
  findCallWorkspace,
  findInboundAgent,
  loadCall,
} from "../store/call.js";
import { flattenHeaders, publicUrlFor, readBody } from "./body.js";
import { receiveWebhook, type WebhookIntakeStore } from "./webhook-intake.js";

/**
 * The engine's HTTP and WebSocket surface.
 *
 * ## Six routes, and why each exists
 *
 * - `GET /health` — Render's health check. Reports draining state, because a draining
 *   instance should be taken out of rotation rather than sent new calls.
 * - `POST /webhook/:provider/incoming` — a carrier telling us someone dialled one of our
 *   numbers. Answers the call and opens a media stream back to us.
 * - `POST /webhook/:provider/status` — carrier status changes.
 * - `WS /media/:callId` — the carrier's or the browser's audio stream. **Authenticated**,
 *   see below.
 * - `POST /calls` — internal, called by the worker to place an outbound call. Requires the
 *   `ENGINE_INTERNAL_TOKEN` bearer token.
 * - `POST /calls/web` — internal, called by the dashboard's server to create a browser test
 *   call. Same bearer token. Answers with the media URL the browser itself connects to,
 *   which only accepts a socket from `WEB_APP_ORIGIN`.
 *
 * ## The media endpoint is the security-critical one
 *
 * It has to be public — a carrier dials it from its own infrastructure — and it is a
 * bidirectional audio socket on a live phone conversation. Without authentication, anyone who
 * learns a call id can listen to a stranger's call and speak to them. Call ids are UUIDs and
 * therefore hard to guess, but they are not secret: they appear in our own API responses.
 *
 * So the URL carries an HMAC token bound to that call id, verified before any audio is wired
 * up. `secrets.ts` explains the construction. The verification here also happens *before*
 * the socket is accepted, so an unauthenticated connection is refused at the HTTP upgrade
 * rather than accepted and then closed — the second form still costs a socket and still tells
 * the attacker the call exists.
 *
 * ## Why the routing is hand-rolled
 *
 * Six routes, two of which are not HTTP at all. A framework would add a dependency, a
 * middleware model, and its own body-parsing — and body parsing is exactly what
 * `parseWebhook` must not have, since it hashes the exact bytes the provider sent.
 */

/** JSON, with the status the error's own code prescribes. */
function sendError(response: ServerResponse, error: AppError): void {
  const status = httpStatusForError[error.code];
  response.writeHead(status, { "content-type": "application/json" });
  // The message and code only. `details` is safe by contract but adds nothing a caller of
  // these endpoints can act on, and `cause` must never be serialised.
  response.end(JSON.stringify({ error: { code: error.code, message: error.message } }));
}

/**
 * The shapes these endpoints answer with.
 *
 * A closed union rather than `unknown`, so a response body is a domain value rather than
 * whatever happened to be in scope. Everything here is written by us — nothing external
 * reaches a response body — so this is the whole vocabulary.
 */
type ResponseBody =
  | { readonly status: "ok" | "draining"; readonly activeCalls: number }
  | { readonly ok: true }
  | EngineCallResponse
  | EngineWebCallResponse;

function sendJson(response: ServerResponse, status: number, body: ResponseBody): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** An outbound call request, as a mutable draft. */
type OutboundCallDraft = {
  -readonly [Key in keyof Parameters<typeof createOutboundCall>[0]]: Parameters<
    typeof createOutboundCall
  >[0][Key];
};

export type EngineServer = {
  readonly server: Server;
  readonly listen: () => Promise<void>;
  readonly close: () => Promise<void>;
};

export function createEngineServer(params: {
  readonly env: Env;
  readonly calls: CallManager;
}): EngineServer {
  const { env, calls } = params;

  const server = createServer((request, response) => {
    // Every handler returns a promise; nothing here awaits it, because a rejection must not
    // become an unhandled rejection and take the process down with every live call on it.
    void handleRequest({ env, calls, request, response }).catch((cause: unknown) => {
      logError(
        "A request handler failed.",
        appError("internal", "The request could not be handled.", {
          retryable: false,
          cause,
        }),
      );
      if (!response.headersSent) {
        sendError(
          response,
          appError("internal", "Something went wrong handling this request.", {
            retryable: false,
          }),
        );
      }
    });
  });

  // `noServer`, so the upgrade is only completed after the token verifies. Letting `ws`
  // handle the upgrade itself would accept the socket first and leave authentication as
  // something to do afterwards, which is a socket an attacker already holds.
  const sockets = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    void handleUpgrade({ env, calls, sockets, request, socket, head }).catch((cause: unknown) => {
      logError(
        "A media upgrade failed.",
        appError("internal", "The media stream could not be attached.", {
          retryable: false,
          cause,
        }),
      );
      socket.destroy();
    });
  });

  return {
    server,
    listen: () =>
      new Promise<void>((resolve) => {
        server.listen(env.PORT, () => {
          log.info("The engine is listening.", {
            port: env.PORT,
            maxConcurrentCalls: env.MAX_CONCURRENT_CALLS,
          });
          resolve();
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        sockets.close();
        server.close(() => resolve());
      }),
  };
}

/** Routes one request. */
async function handleRequest(params: {
  readonly env: Env;
  readonly calls: CallManager;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
}): Promise<void> {
  const { env, calls, request, response } = params;

  // Parsed against a fixed base rather than the request's own host: only the path and query
  // are wanted here, and a forged `Host` must not influence routing.
  const url = new URL(request.url ?? "/", "http://engine.internal");
  const path = url.pathname;

  if (request.method === "GET" && path === "/health") {
    handleHealth({ calls, response });
    return;
  }

  const webhook = matchTelephonyWebhookPath(path);
  // GET as well as POST: Exotel's Voicebot applet looks up its stream URL with a GET, and
  // Vonage's answer webhook defaults to one. A GET's parameters are its query string, which
  // the adapter verifies exactly as it would a form body.
  if ((request.method === "POST" || request.method === "GET") && webhook !== null) {
    await handleWebhook({ env, calls, request, response, ...webhook });
    return;
  }

  if (request.method === "GET" && path === plivoTransferPath) {
    handlePlivoTransfer(url, response);
    return;
  }

  const internalRoute =
    request.method === "POST" && path === "/calls"
      ? handlePlaceCall
      : request.method === "POST" && path === "/calls/web"
        ? handleCreateWebCall
        : null;

  if (internalRoute !== null) {
    if (
      !isInternalCaller({
        expected: env.ENGINE_INTERNAL_TOKEN,
        authorization: request.headers.authorization,
      })
    ) {
      sendError(
        response,
        appError("unauthenticated", "This endpoint needs the engine's internal token.", {
          retryable: false,
        }),
      );
      return;
    }
    await internalRoute({ env, calls, request, response });
    return;
  }

  sendError(response, appError("not_found", "No such endpoint.", { retryable: false }));
}

/** An internal request body, parsed as JSON but not yet validated. */
async function readJson(request: IncomingMessage): Promise<Result<unknown>> {
  const rawBody = await readBody(request);
  if (!rawBody.ok) return rawBody;
  try {
    return ok(JSON.parse(rawBody.value));
  } catch {
    return err(
      appError("invalid_input", "This request body is not valid JSON.", { retryable: false }),
    );
  }
}

/**
 * Render's health check.
 *
 * Reports 503 while draining, which is what takes the instance out of rotation. Answering
 * 200 during a drain keeps the load balancer sending calls into a window that is closing,
 * and those calls are the ones that get cut off.
 */
function handleHealth(params: {
  readonly calls: CallManager;
  readonly response: ServerResponse;
}): void {
  const { calls, response } = params;
  const draining = calls.isDraining;

  sendJson(response, draining ? 503 : 200, {
    status: draining ? "draining" : "ok",
    activeCalls: calls.activeCount,
  });
}

/**
 * Handles a carrier webhook: HTTP in and out only.
 *
 * Routing, verification and dispatch are `receiveWebhook`'s, written once against the adapter
 * interface; this turns the request into its inputs and its outcome into a response.
 */
async function handleWebhook(params: {
  readonly env: Env;
  readonly calls: CallManager;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly provider: string;
  readonly kind: "incoming" | "status";
}): Promise<void> {
  const { env, calls, request, response, provider, kind } = params;

  const adapter = telephonyFor(provider);
  if (adapter === undefined) {
    sendError(
      response,
      appError("not_found", `VoxAI has no telephony adapter for ${provider}.`, {
        details: { provider },
        retryable: false,
      }),
    );
    return;
  }

  const rawBody = await webhookPayload(request);
  if (!rawBody.ok) {
    sendError(response, rawBody.error);
    return;
  }

  const outcome = await receiveWebhook({
    adapter,
    endpoint: kind,
    rawBody: rawBody.value,
    headers: flattenHeaders(request),
    // The public URL, because Twilio signs it. See `publicUrlFor` for why this comes from
    // configuration rather than the socket.
    url: publicUrlFor(env.PUBLIC_ENGINE_URL, request),
    store: webhookStore,
  });

  if (!outcome.ok) {
    sendError(response, outcome.error);
    return;
  }

  switch (outcome.value.kind) {
    case "acknowledged":
      sendJson(response, 200, { ok: true });
      return;
    case "answer_incoming":
      await answerIncomingCall({
        env,
        calls,
        response,
        provider,
        event: outcome.value.event,
        workspaceId: outcome.value.workspaceId,
        credentials: outcome.value.credentials,
      });
      return;
  }
}

/** The webhook intake's store, backed by the real database. */
const webhookStore: WebhookIntakeStore = {
  workspaceForNumber: async (dialled) => {
    const routed = await findInboundAgent(dialled);
    return routed.ok ? ok(routed.value.workspaceId) : err(routed.error);
  },
  workspaceForCall: async (params) => {
    const call = await findCallWorkspace(params);
    return call.ok ? ok(call.value.workspaceId) : err(call.error);
  },
  credentialsFor: getCredential,
  applyProviderStatus,
  attachRecording,
};

/**
 * Serves the `<Dial>` a Plivo transfer redirects the caller's leg to.
 *
 * Unauthenticated, like the XML any carrier fetches. It only describes a dial and acts on
 * nothing: Plivo fetches it because our signed transfer request told it to, and fetching it
 * any other way dials no one.
 */
function handlePlivoTransfer(url: URL, response: ServerResponse): void {
  const to = e164Schema.safeParse(url.searchParams.get("to"));
  const mode = transferModeSchema.safeParse(url.searchParams.get("mode"));
  if (!to.success || !mode.success) {
    sendError(
      response,
      appError("invalid_input", "A transfer needs an E.164 number and a mode.", {
        retryable: false,
      }),
    );
    return;
  }
  response.writeHead(200, { "content-type": "application/xml" });
  response.end(plivoTransferXml(to.data, mode.data));
}

const transferModeSchema = z.enum(transferModes);

/**
 * The webhook's parameters as text: the body for a POST, the query string for a GET.
 *
 * A GET carries its parameters in the URL and nothing in the body, so the query string is
 * handed on in the body's place. The adapter reads it as a form, which is the encoding a
 * query string already has.
 */
async function webhookPayload(request: IncomingMessage): Promise<Result<string>> {
  if (request.method !== "GET") return readBody(request);
  return ok(new URL(request.url ?? "/", "http://engine.internal").search.replace(/^\?/, ""));
}

/**
 * Answers an inbound call and points its media stream back at us.
 *
 * Everything before the answer has to be fast: the caller is holding a ringing phone. Two
 * indexed reads and an insert, then the adapter's answer, which is markup in the response for
 * some carriers and REST commands for others.
 */
async function answerIncomingCall(params: {
  readonly env: Env;
  readonly calls: CallManager;
  readonly response: ServerResponse;
  readonly provider: string;
  readonly event: { readonly providerCallId: string; readonly from: string; readonly to: string };
  /** The workspace whose credentials verified the webhook. */
  readonly workspaceId: string;
  readonly credentials: Readonly<Record<string, string>>;
}): Promise<void> {
  const { env, calls, response, provider, event, credentials } = params;

  const admitted = calls.admits();
  if (!admitted.ok) {
    // Refused rather than answered badly. A carrier that gets an error will usually try its
    // failover, which is a better outcome than a call answered by an instance that is
    // shutting down.
    sendError(response, admitted.error);
    return;
  }

  const routed = await findInboundAgent(event.to);
  if (!routed.ok) {
    logError("An inbound call could not be routed.", routed.error, { provider });
    sendError(response, routed.error);
    return;
  }

  // The number must live in the workspace whose secret verified the webhook. A mismatch means
  // one tenant's signature is being used to start a call on another tenant's agent.
  if (routed.value.workspaceId !== params.workspaceId) {
    sendError(
      response,
      appError("forbidden", "This webhook could not be verified.", {
        details: { provider },
        retryable: false,
      }),
    );
    return;
  }

  const version = await resolveCurrentVersion({
    workspaceId: routed.value.workspaceId,
    agentId: routed.value.agentId,
  });
  if (!version.ok) {
    logError("An inbound call's agent has no runnable version.", version.error, { provider });
    sendError(response, version.error);
    return;
  }

  const created = await createInboundCall({
    workspaceId: routed.value.workspaceId,
    agentId: routed.value.agentId,
    // Pinned here, once. Every later read of this call's configuration uses this number.
    agentVersion: version.value,
    telephonyProvider: provider,
    providerCallId: event.providerCallId,
    fromNumber: event.from,
    toNumber: event.to,
  });
  if (!created.ok) {
    sendError(response, created.error);
    return;
  }

  const adapter = telephonyFor(provider);
  if (adapter === undefined) {
    sendError(
      response,
      appError("not_found", `VoxAI has no telephony adapter for ${provider}.`, {
        retryable: false,
      }),
    );
    return;
  }

  const token = issueMediaToken({
    masterKey: env.CREDENTIAL_ENCRYPTION_KEY,
    callId: created.value.callId,
  });
  const streamUrl = mediaStreamUrl(env.PUBLIC_ENGINE_URL, created.value.callId, token);

  log.info("Answering an inbound call.", {
    provider,
    callId: created.value.callId,
    // Redacted: the stream URL carries the media token in its query string.
    streamUrl: redactUrl(streamUrl),
  });

  const answer = await adapter.answerIncoming({
    providerCallId: event.providerCallId,
    streamUrl,
    // Echoed back in the `start` frame. The call id is here so the media handler can
    // cross-check the socket's path against what the carrier believes it connected for.
    customParameters: { callId: created.value.callId },
    credentials,
  });
  if (!answer.ok) {
    logError("An inbound call could not be answered.", answer.error, {
      provider,
      callId: created.value.callId,
    });
    sendError(response, answer.error);
    return;
  }

  switch (answer.value.kind) {
    case "respond":
      response.writeHead(200, { "content-type": answer.value.contentType });
      response.end(answer.value.body);
      return;
    case "acknowledge":
      sendJson(response, 200, { ok: true });
      return;
  }
}

/**
 * Places an outbound call.
 *
 * Internal: called by the worker. The service is public so carriers can reach it, so this
 * endpoint is reachable from the internet too, and `handleRequest` admits only callers that
 * present `ENGINE_INTERNAL_TOKEN` before this runs.
 */
async function handlePlaceCall(params: {
  readonly env: Env;
  readonly calls: CallManager;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
}): Promise<void> {
  const { env, calls, request, response } = params;

  const admitted = calls.admits();
  if (!admitted.ok) {
    sendError(response, admitted.error);
    return;
  }

  const json = await readJson(request);
  if (!json.ok) {
    sendError(response, json.error);
    return;
  }

  const parsed = engineCallRequestSchema.safeParse(json.value);
  if (!parsed.success) {
    sendError(
      response,
      appError("invalid_input", "This call request is missing required fields.", {
        retryable: false,
        cause: parsed.error,
      }),
    );
    return;
  }

  const body = parsed.data;

  const version = await resolveCurrentVersion({
    workspaceId: body.workspaceId,
    agentId: body.agentId,
  });
  if (!version.ok) {
    sendError(response, version.error);
    return;
  }

  const agent = await loadPinnedVersion({
    workspaceId: body.workspaceId,
    agentId: body.agentId,
    version: version.value,
  });
  if (!agent.ok) {
    sendError(response, agent.error);
    return;
  }

  const provider = agent.value.config.telephonyProvider;
  const adapter = telephonyFor(provider);
  if (adapter === undefined) {
    sendError(
      response,
      appError("invalid_state", `VoxAI has no telephony adapter for ${provider}.`, {
        details: { provider },
        retryable: false,
      }),
    );
    return;
  }

  const fromNumber = body.fromNumber;
  if (fromNumber === undefined) {
    // Resolving the agent's bound number needs a `phone_number` lookup by agent, which
    // nothing in the store layer offers yet. Reported plainly rather than guessed at: dialling
    // from the wrong number is worse than refusing.
    sendError(
      response,
      appError(
        "invalid_input",
        "This call needs a fromNumber. Resolving the agent's bound number is not implemented yet.",
        { retryable: false },
      ),
    );
    return;
  }

  const credentials = await getCredential({ workspaceId: body.workspaceId, provider });
  if (!credentials.ok) {
    sendError(response, credentials.error);
    return;
  }

  // Assigned rather than spread conditionally: the idempotency column is unique-indexed
  // `where idempotency_key is not null`, so an explicit `undefined` becoming a NULL is the
  // difference between "no key" and a key that collides with every other keyless call.
  const draft: OutboundCallDraft = {
    workspaceId: body.workspaceId,
    agentId: body.agentId,
    agentVersion: version.value,
    telephonyProvider: provider,
    fromNumber,
    toNumber: body.toNumber,
    variables: body.variables,
  };
  if (body.idempotencyKey !== undefined) draft.idempotencyKey = body.idempotencyKey;
  if (body.batchId !== undefined) draft.batchId = body.batchId;

  const created = await createOutboundCall(draft);
  if (!created.ok) {
    sendError(response, created.error);
    return;
  }

  if (created.value.reused) {
    // The idempotency path: "a retried request with the same key returns the original call
    // rather than dialling the recipient twice, which is the kind of bug that gets an account
    // reported."
    sendJson(response, 200, { callId: created.value.callId, reused: true });
    return;
  }

  const token = issueMediaToken({
    masterKey: env.CREDENTIAL_ENCRYPTION_KEY,
    callId: created.value.callId,
  });

  const placed = await adapter.placeCall({
    to: body.toNumber,
    from: fromNumber,
    credentials: credentials.value,
    streamUrl: mediaStreamUrl(env.PUBLIC_ENGINE_URL, created.value.callId, token),
    statusCallbackUrl: telephonyWebhookUrl(env.PUBLIC_ENGINE_URL, provider, "status"),
    // The provider enforces its own ceiling as a backstop, "so a bug in our engine must not
    // be able to hold a line open indefinitely."
    maxDurationSec: agent.value.config.conversation.maxDurationSec,
    record: agent.value.config.conversation.recordCalls,
  });

  if (!placed.ok) {
    logError("An outbound call could not be placed.", placed.error, {
      callId: created.value.callId,
    });
    sendError(response, placed.error);
    return;
  }

  await attachProviderCallId({
    callId: created.value.callId,
    workspaceId: body.workspaceId,
    providerCallId: placed.value.providerCallId,
  });

  log.info("An outbound call was placed.", {
    callId: created.value.callId,
    provider,
    agentId: body.agentId,
  });

  sendJson(response, 201, { callId: created.value.callId, reused: false });
}

/**
 * Creates a browser test call and hands back the URL its browser connects to.
 *
 * Internal: called by the dashboard's server, which holds `ENGINE_INTERNAL_TOKEN` and has
 * already checked the user may use this workspace. Everything that can fail is checked here,
 * before the browser connects, so a missing key reads as a message on the button the user
 * just pressed rather than a call that connects and drops.
 */
async function handleCreateWebCall(params: {
  readonly env: Env;
  readonly calls: CallManager;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
}): Promise<void> {
  const { env, calls, request, response } = params;

  const admitted = calls.admits();
  if (!admitted.ok) {
    sendError(response, admitted.error);
    return;
  }

  const json = await readJson(request);
  if (!json.ok) {
    sendError(response, json.error);
    return;
  }

  const parsed = engineWebCallRequestSchema.safeParse(json.value);
  if (!parsed.success) {
    sendError(
      response,
      appError("invalid_input", "A test call needs a workspaceId and an agentId.", {
        retryable: false,
        cause: parsed.error,
      }),
    );
    return;
  }
  const { workspaceId, agentId } = parsed.data;

  if (env.WEB_APP_ORIGIN === undefined) {
    sendError(
      response,
      appError("invalid_state", "Browser test calls need WEB_APP_ORIGIN set on the engine.", {
        retryable: false,
      }),
    );
    return;
  }

  const version = await resolveCurrentVersion({ workspaceId, agentId });
  if (!version.ok) {
    sendError(response, version.error);
    return;
  }

  const agent = await loadPinnedVersion({ workspaceId, agentId, version: version.value });
  if (!agent.ok) {
    sendError(response, agent.error);
    return;
  }

  // Resolved only to be checked: the call manager resolves them again when the browser
  // connects, through the same function, so this cannot vouch for providers the call skips.
  const providers = await providersForCall(env, { workspaceId, config: agent.value.config });
  if (!providers.ok) {
    sendError(response, providers.error);
    return;
  }

  const now = Date.now();
  const created = await createWebCall({
    workspaceId,
    agentId,
    agentVersion: version.value,
    limit: env.MAX_WEB_CALLS_PER_WORKSPACE,
    // A test call still unconnected after its media URL expired can never connect.
    staleBefore: new Date(now - WEB_CALL_TOKEN_TTL_MS),
  });
  if (!created.ok) {
    sendError(response, created.error);
    return;
  }

  const { callId } = created.value;
  const token = issueMediaToken({
    masterKey: env.CREDENTIAL_ENCRYPTION_KEY,
    callId,
    now,
    ttlMs: WEB_CALL_TOKEN_TTL_MS,
  });

  log.info("A browser test call was created.", { callId, agentId });

  sendJson(response, 201, {
    callId,
    mediaUrl: mediaStreamUrl(env.PUBLIC_ENGINE_URL, callId, token),
    expiresAt: now + WEB_CALL_TOKEN_TTL_MS,
  });
}

/**
 * Completes a media socket upgrade, if and only if the token verifies.
 *
 * The order here is the security property. The token is checked, then the call is loaded,
 * then the socket is accepted. Accepting first and verifying after would hand an attacker a
 * live socket and tell them whether the call exists.
 */
async function handleUpgrade(params: {
  readonly env: Env;
  readonly calls: CallManager;
  readonly sockets: WebSocketServer;
  readonly request: IncomingMessage;
  readonly socket: Duplex;
  readonly head: Buffer;
}): Promise<void> {
  const { env, calls, sockets, request, socket, head } = params;

  const url = new URL(request.url ?? "/", "http://engine.internal");
  const route = matchMediaStreamPath(url.pathname);

  if (route === null) {
    refuseUpgrade(socket, 404, "Not Found");
    return;
  }
  const { callId } = route;

  // The token rides in the query string, or as a last path segment for carriers that treat a
  // stream URL's query string as their own custom parameters, as Exotel does.
  const token = route.pathToken ?? url.searchParams.get("token");
  if (token === null) {
    // No log of the URL: it would carry the token if one were present.
    log.warn("A media stream was refused: no token.", { callId });
    refuseUpgrade(socket, 403, "Forbidden");
    return;
  }

  const verified = verifyMediaToken({
    masterKey: env.CREDENTIAL_ENCRYPTION_KEY,
    callId,
    token,
  });
  if (!verified.ok) {
    // The token itself is never logged, and the failure reason is deliberately not
    // distinguished — see `secrets.ts`.
    log.warn("A media stream was refused: the token did not verify.", { callId });
    refuseUpgrade(socket, 403, "Forbidden");
    return;
  }

  const admitted = calls.admits();
  if (!admitted.ok) {
    log.warn("A media stream was refused.", { callId, reason: admitted.error.code });
    refuseUpgrade(socket, 503, "Service Unavailable");
    return;
  }

  if (calls.has(callId)) {
    // A second socket for a live call. Refused rather than allowed to replace the first,
    // which would let a valid token be replayed to hijack a conversation in progress.
    log.warn("A second media stream was refused for a live call.", { callId });
    refuseUpgrade(socket, 409, "Conflict");
    return;
  }

  const call = await loadCall(callId);
  if (!call.ok) {
    log.warn("A media stream was refused: no such call.", { callId });
    refuseUpgrade(socket, 404, "Not Found");
    return;
  }

  // A token stays valid for minutes, and a call can end well inside that, so a valid token
  // must not be able to start a finished conversation over again.
  if (isTerminalStatus(call.value.status)) {
    log.warn("A media stream was refused: the call has ended.", { callId });
    refuseUpgrade(socket, 410, "Gone");
    return;
  }

  if (call.value.direction === "web") {
    // Carriers send no `Origin`, so this binds only browser calls. A browser always sends
    // one on a WebSocket and a page cannot forge it, so a leaked media URL opened from any
    // other site is refused.
    if (env.WEB_APP_ORIGIN === undefined || request.headers.origin !== env.WEB_APP_ORIGIN) {
      log.warn("A browser media stream was refused: wrong origin.", { callId });
      refuseUpgrade(socket, 403, "Forbidden");
      return;
    }
    // A test call connects exactly once. A reconnect, even with a still-valid token, would
    // otherwise start a second conversation on a call already running or finished.
    if (call.value.status !== "queued") {
      log.warn("A browser media stream was refused: the call already connected.", { callId });
      refuseUpgrade(socket, 409, "Conflict");
      return;
    }
  }

  sockets.handleUpgrade(request, socket, head, (raw) => {
    const controller = new AbortController();
    // The bridge is what turns `ws`'s Buffer-delivering EventEmitter into the DOM
    // `WebSocket` the adapters expect. Without it every frame is silently dropped — see
    // `media/socket.ts`.
    const media = attachMedia({
      telephonyProvider: call.value.telephonyProvider,
      socket: bridgeMediaSocket(raw),
      signal: controller.signal,
    });

    if (!media.ok) {
      logError("A media session could not be attached.", media.error, { callId });
      raw.close();
      return;
    }

    raw.on("close", () => controller.abort());

    const started = calls.start({ callId, media: media.value });
    if (!started.ok) {
      logError("A call could not be started.", started.error, { callId });
      raw.close();
    }
  });
}

/**
 * Refuses an upgrade with a real HTTP response.
 *
 * A status line rather than a bare `destroy()`, so a misconfigured carrier gets a diagnosable
 * refusal instead of a connection reset. No body, and no detail about why: an attacker
 * probing this endpoint learns only that they were refused.
 */
function refuseUpgrade(socket: Duplex, status: number, reason: string): void {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}
