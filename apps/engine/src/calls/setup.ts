import {
  appError,
  audioProfileFor,
  err,
  isTerminalStatus,
  ok,
  type engineCallRequestSchema,
  type EngineCallResponse,
  type EngineWebCallRequest,
  type EngineWebCallResponse,
  type Result,
} from "@voxai/core";
import { getCredential } from "@voxai/db";
import type { z } from "zod";
import {
  mediaStreamUrl,
  outboundAnswerUrl,
  telephonyFor,
  telephonyWebhookUrl,
  type MediaSession,
  type TelephonyAdapter,
} from "@voxai/providers";
import { prepareGreeting } from "../conversation/greeting-audio.js";
import { fillVariables } from "../conversation/prompt.js";
import { providersForCall } from "../conversation/providers.js";
import type { Env } from "../env.js";
import { log, logError, redactUrl } from "../log.js";
import { issueMediaToken, verifyMediaToken, WEB_CALL_TOKEN_TTL_MS } from "../secrets.js";
import { loadPinnedVersion, resolveCurrentVersion } from "../store/agent.js";
import {
  attachProviderCallId,
  createInboundCall,
  createOutboundCall,
  createWebCall,
  findDefaultFromNumber,
  findInboundAgent,
  loadCall,
  type CallRow,
} from "../store/call.js";
import type { CallManager } from "./manager.js";

/**
 * Call setup: everything that turns a request for a call into a call the engine can run.
 *
 * ## What it hides
 *
 * Four kinds of call start here (a carrier's inbound call, an outbound call the worker asks
 * for, a browser test call, and the media socket any of them later opens), and each needs the
 * same sequence underneath:
 *
 * - **Admission.** The call manager's capacity and draining check, asked first, so an
 *   instance that is shutting down refuses before it writes anything.
 * - **Version pinning.** The agent's current version is resolved once, when the call row is
 *   created. Pinned here, once. Every later read of this call's configuration uses this
 *   number, so an edit mid-call cannot change the conversation in progress.
 * - **Credentials** for the carrier, read from the workspace's store.
 * - **The media token and stream URL**, which is what authenticates the media socket. See
 *   `secrets.ts` for the construction.
 * - **Row creation**, through the call store.
 *
 * ## What it does not do
 *
 * HTTP, request body parsing, and webhook verification. The routes in `http/server.ts` parse
 * what arrives and turn these results into responses; this module takes parsed, verified
 * input and answers with discriminated results.
 */

/** What an inbound carrier webhook tells setup, after verification. */
export type InboundCall = {
  readonly provider: string;
  readonly providerCallId: string;
  readonly from: string;
  readonly to: string;
  /** The workspace whose credentials verified the webhook. */
  readonly workspaceId: string;
  readonly credentials: Readonly<Record<string, string>>;
};

export type IncomingAnswer = Awaited<ReturnType<TelephonyAdapter["answerIncoming"]>>;

export type MediaRequest = {
  readonly callId: string;
  /** From the path or the query string; null when neither had one. */
  readonly token: string | null;
  /** The upgrade's `Origin` header. */
  readonly origin: string | undefined;
};

export type MediaRefusal =
  | "no_token"
  | "bad_token"
  | "unavailable"
  | "already_live"
  | "no_such_call"
  | "ended"
  | "wrong_origin"
  | "already_connected"
  | "no_adapter";

export type MediaAdmission =
  | {
      readonly kind: "admitted";
      readonly call: CallRow;
      /** Binds the accepted socket to the call's telephony adapter. */
      readonly attach: (socket: WebSocket, signal: AbortSignal) => MediaSession;
    }
  | { readonly kind: "refused"; readonly reason: MediaRefusal };

/**
 * `POST /calls` after the route has parsed it: the schema's output, so defaults such as an
 * omitted `variables` are already applied.
 */
export type ParsedCallRequest = z.output<typeof engineCallRequestSchema>;

/** An outbound call request, as a mutable draft. */
type OutboundCallDraft = {
  -readonly [Key in keyof Parameters<typeof createOutboundCall>[0]]: Parameters<
    typeof createOutboundCall
  >[0][Key];
};

function refused(reason: MediaRefusal): MediaAdmission {
  return { kind: "refused", reason };
}

/** Everything that turns a request for a call into a call the engine can run. */
export type CallSetup = {
  readonly answerInbound: (input: InboundCall) => Promise<IncomingAnswer>;
  readonly placeOutbound: (request: ParsedCallRequest) => Promise<Result<EngineCallResponse>>;
  readonly createWebCall: (request: EngineWebCallRequest) => Promise<Result<EngineWebCallResponse>>;
  readonly admitMedia: (request: MediaRequest) => Promise<MediaAdmission>;
};

export function createCallSetup(deps: {
  readonly env: Env;
  readonly calls: Pick<CallManager, "admits" | "has">;
  /** Injected for tests. Defaults to `telephonyFor` from `@voxai/providers`. */
  readonly telephony?: (provider: string) => TelephonyAdapter | undefined;
}): CallSetup {
  const { env, calls } = deps;
  const telephony = deps.telephony ?? telephonyFor;

  return {
    /**
     * Answers an inbound call and points its media stream back at us.
     *
     * Everything before the answer has to be fast: the caller is holding a ringing phone. Two
     * indexed reads and an insert, then the adapter's answer, which is markup in the response
     * for some carriers and REST commands for others.
     */
    answerInbound: async (input) => {
      const { provider } = input;

      const admitted = calls.admits();
      if (!admitted.ok) {
        // Refused rather than answered badly. A carrier that gets an error will usually try
        // its failover, which is a better outcome than a call answered by an instance that is
        // shutting down.
        return admitted;
      }

      const routed = await findInboundAgent(input.to);
      if (!routed.ok) {
        logError("An inbound call could not be routed.", routed.error, { provider });
        return routed;
      }

      // The number must live in the workspace whose secret verified the webhook. A mismatch
      // means one tenant's signature is being used to start a call on another tenant's agent.
      if (routed.value.workspaceId !== input.workspaceId) {
        return err(
          appError("forbidden", "This webhook could not be verified.", {
            details: { provider },
            retryable: false,
          }),
        );
      }

      const version = await resolveCurrentVersion({
        workspaceId: routed.value.workspaceId,
        agentId: routed.value.agentId,
      });
      if (!version.ok) {
        logError("An inbound call's agent has no runnable version.", version.error, { provider });
        return version;
      }

      // Looked up before the row is created, so an unsupported provider leaves no call behind.
      const adapter = telephony(provider);
      if (adapter === undefined) {
        return err(
          appError("not_found", `Bulbula has no telephony adapter for ${provider}.`, {
            retryable: false,
          }),
        );
      }

      const created = await createInboundCall({
        workspaceId: routed.value.workspaceId,
        agentId: routed.value.agentId,
        // Pinned here, once. Every later read of this call's configuration uses this number.
        agentVersion: version.value,
        telephonyProvider: provider,
        providerCallId: input.providerCallId,
        fromNumber: input.from,
        toNumber: input.to,
      });
      if (!created.ok) return created;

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
        providerCallId: input.providerCallId,
        streamUrl,
        // Echoed back in the `start` frame. The call id is here so the media handler can
        // cross-check the socket's path against what the carrier believes it connected for.
        customParameters: { callId: created.value.callId },
        credentials: input.credentials,
      });
      if (!answer.ok) {
        logError("An inbound call could not be answered.", answer.error, {
          provider,
          callId: created.value.callId,
        });
      }
      return answer;
    },

    /** Places an outbound call the worker asked for. */
    placeOutbound: async (body) => {
      const admitted = calls.admits();
      if (!admitted.ok) return admitted;

      const version = await resolveCurrentVersion({
        workspaceId: body.workspaceId,
        agentId: body.agentId,
      });
      if (!version.ok) return version;

      const agent = await loadPinnedVersion({
        workspaceId: body.workspaceId,
        agentId: body.agentId,
        version: version.value,
      });
      if (!agent.ok) return agent;

      const provider = agent.value.config.telephonyProvider;
      const adapter = telephony(provider);
      if (adapter === undefined) {
        return err(
          appError("invalid_state", `Bulbula has no telephony adapter for ${provider}.`, {
            details: { provider },
            retryable: false,
          }),
        );
      }

      // The agent's own number when the request names none, as a campaign with no "dial
      // from" does. Refused rather than guessed at when the workspace has no number on the
      // agent's carrier: dialling from a number on another carrier is not possible, and
      // from the wrong one is worse than refusing.
      const fromNumber =
        body.fromNumber ??
        (await findDefaultFromNumber({
          workspaceId: body.workspaceId,
          agentId: body.agentId,
          provider,
        }));
      if (fromNumber === null) {
        return err(
          appError(
            "invalid_input",
            `There is no ${provider} number in this workspace to call from. Import one on the Phone numbers page.`,
            { details: { provider }, retryable: false },
          ),
        );
      }

      const credentials = await getCredential({ workspaceId: body.workspaceId, provider });
      if (!credentials.ok) return credentials;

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
      if (!created.ok) return created;

      if (created.value.reused) {
        // The idempotency path: "a retried request with the same key returns the original
        // call rather than dialling the recipient twice, which is the kind of bug that gets an
        // account reported."
        return ok({ callId: created.value.callId, reused: true });
      }

      // The greeting is synthesised while the phone rings, so it plays the moment the call
      // is answered. In the background: dialling never waits on it, and a failure only
      // means the greeting is spoken live.
      const agentConfig = agent.value.config;
      void providersForCall(env, { workspaceId: body.workspaceId, config: agentConfig }).then(
        (providers) => {
          if (!providers.ok) return;
          prepareGreeting({
            callId: created.value.callId,
            text: fillVariables(agentConfig.conversation.welcomeMessage, body.variables),
            synthesizer: providers.value.synthesizer,
            config: agentConfig.synthesizer,
            language: agentConfig.primaryLanguage,
            audio: audioProfileFor(provider),
          });
        },
      );

      const token = issueMediaToken({
        masterKey: env.CREDENTIAL_ENCRYPTION_KEY,
        callId: created.value.callId,
      });

      const placed = await adapter.placeCall({
        to: body.toNumber,
        from: fromNumber,
        credentials: credentials.value,
        streamUrl: mediaStreamUrl(env.PUBLIC_ENGINE_URL, created.value.callId, token),
        answerUrl: outboundAnswerUrl(env.PUBLIC_ENGINE_URL, provider, created.value.callId, token),
        statusCallbackUrl: telephonyWebhookUrl(env.PUBLIC_ENGINE_URL, provider, "status"),
        // The provider enforces its own ceiling as a backstop, "so a bug in our engine must
        // not be able to hold a line open indefinitely."
        maxDurationSec: agent.value.config.conversation.maxDurationSec,
        record: agent.value.config.conversation.recordCalls,
      });

      if (!placed.ok) {
        logError("An outbound call could not be placed.", placed.error, {
          callId: created.value.callId,
        });
        return placed;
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

      return ok({ callId: created.value.callId, reused: false });
    },

    /**
     * Creates a browser test call and the URL its browser connects to.
     *
     * Everything that can fail is checked here, before the browser connects, so a missing key
     * reads as a message on the button the user just pressed rather than a call that connects
     * and drops.
     */
    createWebCall: async ({ workspaceId, agentId }) => {
      const admitted = calls.admits();
      if (!admitted.ok) return admitted;

      if (env.WEB_APP_ORIGIN === undefined) {
        return err(
          appError("invalid_state", "Browser test calls need WEB_APP_ORIGIN set on the engine.", {
            retryable: false,
          }),
        );
      }

      const version = await resolveCurrentVersion({ workspaceId, agentId });
      if (!version.ok) return version;

      const agent = await loadPinnedVersion({ workspaceId, agentId, version: version.value });
      if (!agent.ok) return agent;

      // Resolved only to be checked: the call manager resolves them again when the browser
      // connects, through the same function, so this cannot vouch for providers the call skips.
      const providers = await providersForCall(env, { workspaceId, config: agent.value.config });
      if (!providers.ok) return providers;

      const now = Date.now();
      const created = await createWebCall({
        workspaceId,
        agentId,
        agentVersion: version.value,
        limit: env.MAX_WEB_CALLS_PER_WORKSPACE,
        // A test call still unconnected after its media URL expired can never connect.
        staleBefore: new Date(now - WEB_CALL_TOKEN_TTL_MS),
      });
      if (!created.ok) return created;

      const { callId } = created.value;
      const token = issueMediaToken({
        masterKey: env.CREDENTIAL_ENCRYPTION_KEY,
        callId,
        now,
        ttlMs: WEB_CALL_TOKEN_TTL_MS,
      });

      log.info("A browser test call was created.", { callId, agentId });

      return ok({
        callId,
        mediaUrl: mediaStreamUrl(env.PUBLIC_ENGINE_URL, callId, token),
        expiresAt: now + WEB_CALL_TOKEN_TTL_MS,
      });
    },

    /**
     * Decides whether a media socket may be accepted, before it is.
     *
     * The order here is the security property. The token is checked, then the call is
     * loaded, and only an admission lets the route accept the socket. Accepting first and
     * verifying after would hand an attacker a live socket and tell them whether the call
     * exists.
     */
    admitMedia: async ({ callId, token, origin }) => {
      if (token === null) {
        // No log of the URL: it would carry the token if one were present.
        log.warn("A media stream was refused: no token.", { callId });
        return refused("no_token");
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
        return refused("bad_token");
      }

      const admitted = calls.admits();
      if (!admitted.ok) {
        log.warn("A media stream was refused.", { callId, reason: admitted.error.code });
        return refused("unavailable");
      }

      if (calls.has(callId)) {
        // A second socket for a live call. Refused rather than allowed to replace the first,
        // which would let a valid token be replayed to hijack a conversation in progress.
        log.warn("A second media stream was refused for a live call.", { callId });
        return refused("already_live");
      }

      const call = await loadCall(callId);
      if (!call.ok) {
        log.warn("A media stream was refused: no such call.", { callId });
        return refused("no_such_call");
      }

      // A token stays valid for minutes, and a call can end well inside that, so a valid
      // token must not be able to start a finished conversation over again.
      if (isTerminalStatus(call.value.status)) {
        log.warn("A media stream was refused: the call has ended.", { callId });
        return refused("ended");
      }

      if (call.value.direction === "web") {
        // Carriers send no `Origin`, so this binds only browser calls. A browser always sends
        // one on a WebSocket and a page cannot forge it, so a leaked media URL opened from any
        // other site is refused.
        if (env.WEB_APP_ORIGIN === undefined || origin !== env.WEB_APP_ORIGIN) {
          log.warn("A browser media stream was refused: wrong origin.", { callId });
          return refused("wrong_origin");
        }
        // A test call connects exactly once. A reconnect, even with a still-valid token,
        // would otherwise start a second conversation on a call already running or finished.
        if (call.value.status !== "queued") {
          log.warn("A browser media stream was refused: the call already connected.", {
            callId,
          });
          return refused("already_connected");
        }
      }

      // The provider id comes from a stored call row, which may name a provider this build no
      // longer implements. Refused before the socket is accepted rather than after.
      const adapter = telephony(call.value.telephonyProvider);
      if (adapter === undefined) {
        log.warn("A media stream was refused: no adapter for its provider.", {
          callId,
          provider: call.value.telephonyProvider,
        });
        return refused("no_adapter");
      }

      return {
        kind: "admitted",
        call: call.value,
        attach: (socket, signal) => adapter.attachMediaSocket({ socket, signal }),
      };
    },
  };
}
