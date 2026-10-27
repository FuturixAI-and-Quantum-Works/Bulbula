import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import {
  appError,
  e164Schema,
  engineCallRequestSchema,
  engineWebCallRequestSchema,
  err,
  httpStatusForError,
  ok,
  transferModes,
  type AppError,
  type EngineCallResponse,
  type EngineWebCallResponse,
  type Result,
} from "@voxai/core";
import {
  matchMediaStreamPath,
  matchOutboundAnswerPath,
  matchTelephonyWebhookPath,
  matchXmlTransferPath,
  mediaStreamUrl,
  plivoTransferXml,
  telephonyFor,
  type OutboundAnswerRoute,
} from "@voxai/providers";
import { WebSocketServer } from "ws";
import { z } from "zod";
import type { CallManager } from "../calls/manager.js";
import type { CallSetup, MediaRefusal } from "../calls/setup.js";
import type { Env } from "../env.js";
import { log, logError } from "../log.js";
import { bridgeMediaSocket } from "../media/socket.js";
import { isInternalCaller, verifyMediaToken } from "../secrets.js";
import { testTool, toolTestRequestSchema, type ToolTestResult } from "../conversation/tool-test.js";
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
  | EngineWebCallResponse
  | ToolTestResult;

function sendJson(response: ServerResponse, status: number, body: ResponseBody): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** What the routes need from the call manager: health reporting and starting a call. */
export type EngineCalls = Pick<CallManager, "isDraining" | "activeCount" | "start">;

export type EngineServer = {
  readonly server: Server;
  readonly listen: () => Promise<void>;
  readonly close: () => Promise<void>;
};

export function createEngineServer(params: {
  readonly env: Env;
  readonly calls: EngineCalls;
  /**
   * `setup` and `webhookStore` are required rather than defaulted, so this module never loads
   * the store at runtime and its routes can be tested against fakes.
   */
  readonly setup: CallSetup;
  readonly webhookStore: WebhookIntakeStore;
}): EngineServer {
  const { env, calls, setup, webhookStore } = params;

  const server = createServer((request, response) => {
    // Every handler returns a promise; nothing here awaits it, because a rejection must not
    // become an unhandled rejection and take the process down with every live call on it.
    void handleRequest({ env, calls, setup, webhookStore, request, response }).catch(
      (cause: unknown) => {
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
      },
    );
  });

  // `noServer`, so the upgrade is only completed after the token verifies. Letting `ws`
  // handle the upgrade itself would accept the socket first and leave authentication as
  // something to do afterwards, which is a socket an attacker already holds.
  const sockets = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    void handleUpgrade({ calls, setup, sockets, request, socket, head }).catch((cause: unknown) => {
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
  readonly calls: EngineCalls;
  readonly setup: CallSetup;
  readonly webhookStore: WebhookIntakeStore;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
}): Promise<void> {
  const { env, calls, setup, webhookStore, request, response } = params;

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
    await handleWebhook({ env, setup, webhookStore, request, response, ...webhook });
    return;
  }

  const transferProvider = request.method === "GET" ? matchXmlTransferPath(path) : null;
  if (transferProvider !== null && xmlTransferProviders.has(transferProvider)) {
    handlePlivoTransfer(url, response);
    return;
  }

  const answer = matchOutboundAnswerPath(path);
  if ((request.method === "POST" || request.method === "GET") && answer !== null) {
    await handleOutboundAnswer({ env, request, response, route: answer });
    return;
  }

  const internalRoute =
    request.method === "POST" && path === "/calls"
      ? handlePlaceCall
      : request.method === "POST" && path === "/calls/web"
        ? handleCreateWebCall
        : request.method === "POST" && path === "/tools/test"
          ? (route: { readonly request: IncomingMessage; readonly response: ServerResponse }) =>
              handleTestTool({ ...route, env })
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
    await internalRoute({ setup, request, response });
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
  readonly calls: EngineCalls;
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
  readonly setup: CallSetup;
  readonly webhookStore: WebhookIntakeStore;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly provider: string;
  readonly kind: "incoming" | "status";
}): Promise<void> {
  const { env, setup, webhookStore, request, response, provider, kind } = params;

  const adapter = telephonyFor(provider);
  if (adapter === undefined) {
    sendError(
      response,
      appError("not_found", `Bulbula has no telephony adapter for ${provider}.`, {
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
        setup,
        response,
        provider,
        event: outcome.value.event,
        workspaceId: outcome.value.workspaceId,
        credentials: outcome.value.credentials,
      });
      return;
  }
}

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

/** The carriers that transfer by fetching a `<Dial>` from the engine. */
const xmlTransferProviders: ReadonlySet<string> = new Set(["plivo", "vobiz"]);

/**
 * Serves the XML that starts an outbound call's media stream, for carriers that fetch
 * instructions when the call is answered (Plivo, Vobiz).
 *
 * The path carries the call's media token, checked here exactly as the socket checks it,
 * so the XML, which names the socket's URL with that token, goes only to whoever already
 * holds it: the carrier this call was dialled through.
 */
async function handleOutboundAnswer(params: {
  readonly env: Env;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly route: OutboundAnswerRoute;
}): Promise<void> {
  const { env, request, response, route } = params;
  // Drained so the carrier's POST completes; its fields are not needed.
  await readBody(request);

  const verified = verifyMediaToken({
    masterKey: env.CREDENTIAL_ENCRYPTION_KEY,
    callId: route.callId,
    token: route.token,
  });
  const adapter = telephonyFor(route.provider);
  if (!verified.ok || adapter === undefined) {
    sendError(
      response,
      appError("forbidden", "This answer URL is not valid for any call.", { retryable: false }),
    );
    return;
  }

  const answer = await adapter.answerIncoming({
    providerCallId: "",
    streamUrl: mediaStreamUrl(env.PUBLIC_ENGINE_URL, route.callId, route.token),
    credentials: {},
  });
  if (!answer.ok || answer.value.kind !== "respond") {
    sendError(
      response,
      answer.ok
        ? appError("invalid_state", "This carrier does not fetch its stream from a URL.", {
            retryable: false,
          })
        : answer.error,
    );
    return;
  }
  response.writeHead(200, { "content-type": answer.value.contentType });
  response.end(answer.value.body);
}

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
 * Answers an inbound call: `CallSetup.answerInbound` decides, this writes the response.
 *
 * The answer is markup in the response for some carriers and REST commands (already sent by
 * the adapter) for others.
 */
async function answerIncomingCall(params: {
  readonly setup: CallSetup;
  readonly response: ServerResponse;
  readonly provider: string;
  readonly event: { readonly providerCallId: string; readonly from: string; readonly to: string };
  /** The workspace whose credentials verified the webhook. */
  readonly workspaceId: string;
  readonly credentials: Readonly<Record<string, string>>;
}): Promise<void> {
  const { setup, response, provider, event } = params;

  const answer = await setup.answerInbound({
    provider,
    providerCallId: event.providerCallId,
    from: event.from,
    to: event.to,
    workspaceId: params.workspaceId,
    credentials: params.credentials,
  });
  if (!answer.ok) {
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
  readonly setup: CallSetup;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
}): Promise<void> {
  const { setup, request, response } = params;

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

  const placed = await setup.placeOutbound(parsed.data);
  if (!placed.ok) {
    sendError(response, placed.error);
    return;
  }
  // 200 for a retried request answered with the original call, 201 for a new one.
  sendJson(response, placed.value.reused ? 200 : 201, placed.value);
}

/**
 * Creates a browser test call and hands back the URL its browser connects to.
 *
 * Internal: called by the dashboard's server, which holds `ENGINE_INTERNAL_TOKEN` and has
 * already checked the user may use this workspace. `CallSetup.createWebCall` checks
 * everything that can fail before the browser connects.
 */
/**
 * `POST /tools/test`: runs one saved tool with sample arguments, for the dashboard's Test
 * button. Internal, behind the same token as placing a call, because it makes a request
 * with a workspace's stored secret.
 */
async function handleTestTool(params: {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly env: Env;
}): Promise<void> {
  const { request, response } = params;
  const json = await readJson(request);
  if (!json.ok) {
    sendError(response, json.error);
    return;
  }
  const parsed = toolTestRequestSchema.safeParse(json.value);
  if (!parsed.success) {
    sendError(
      response,
      appError("invalid_input", "A tool test needs a workspaceId, a toolId and arguments.", {
        retryable: false,
        cause: parsed.error,
      }),
    );
    return;
  }
  const result = await testTool({
    request: parsed.data,
    allowsPrivateNetworks: params.env.OUTBOUND_ALLOW_PRIVATE_NETWORKS,
  });
  if (!result.ok) {
    sendError(response, result.error);
    return;
  }
  sendJson(response, 200, result.value);
}

async function handleCreateWebCall(params: {
  readonly setup: CallSetup;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
}): Promise<void> {
  const { setup, request, response } = params;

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

  const created = await setup.createWebCall(parsed.data);
  if (!created.ok) {
    sendError(response, created.error);
    return;
  }
  sendJson(response, 201, created.value);
}

/**
 * Completes a media socket upgrade, if and only if the token verifies.
 *
 * The order here is the security property. `CallSetup.admitMedia` checks the token, then
 * loads the call, and only its admission lets this accept the socket. Accepting first and
 * verifying after would hand an attacker a live socket and tell them whether the call exists.
 */
async function handleUpgrade(params: {
  readonly calls: EngineCalls;
  readonly setup: CallSetup;
  readonly sockets: WebSocketServer;
  readonly request: IncomingMessage;
  readonly socket: Duplex;
  readonly head: Buffer;
}): Promise<void> {
  const { calls, setup, sockets, request, socket, head } = params;

  const url = new URL(request.url ?? "/", "http://engine.internal");
  const route = matchMediaStreamPath(url.pathname);

  if (route === null) {
    refuseUpgrade(socket, 404, "Not Found");
    return;
  }
  const { callId } = route;

  const admission = await setup.admitMedia({
    callId,
    // The token rides as the last path segment, because Twilio drops a stream URL's query
    // string and Exotel claims it for custom parameters. The query form is still accepted.
    token: route.pathToken ?? url.searchParams.get("token"),
    origin: request.headers.origin,
  });
  if (admission.kind === "refused") {
    const [status, reason] = refusalStatus(admission.reason);
    refuseUpgrade(socket, status, reason);
    return;
  }

  sockets.handleUpgrade(request, socket, head, (raw) => {
    const controller = new AbortController();
    raw.on("close", () => controller.abort());

    // The bridge is what turns `ws`'s Buffer-delivering EventEmitter into the DOM
    // `WebSocket` the adapters expect. Without it every frame is silently dropped — see
    // `media/socket.ts`.
    const started = calls.start({
      call: admission.call,
      media: admission.attach(bridgeMediaSocket(raw), controller.signal),
    });
    if (!started.ok) {
      logError("A call could not be started.", started.error, { callId });
      raw.close();
    }
  });
}

/** The status line a refused media upgrade is answered with. */
function refusalStatus(reason: MediaRefusal): readonly [number, string] {
  switch (reason) {
    case "no_token":
    case "bad_token":
    case "wrong_origin":
      return [403, "Forbidden"];
    case "unavailable":
      return [503, "Service Unavailable"];
    case "already_live":
    case "already_connected":
    case "no_adapter":
      return [409, "Conflict"];
    case "no_such_call":
      return [404, "Not Found"];
    case "ended":
      return [410, "Gone"];
  }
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
