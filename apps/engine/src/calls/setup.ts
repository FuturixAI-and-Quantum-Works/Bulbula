import {
  appError,
  err,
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
  telephonyFor,
  telephonyWebhookUrl,
  type MediaSession,
  type TelephonyAdapter,
} from "@voxai/providers";
import { providersForCall } from "../conversation/providers.js";
import type { Env } from "../env.js";
import { log, logError } from "../log.js";
import { issueMediaToken, WEB_CALL_TOKEN_TTL_MS } from "../secrets.js";
import { loadPinnedVersion, resolveCurrentVersion } from "../store/agent.js";
import {
  attachProviderCallId,
  createOutboundCall,
  createWebCall,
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
    answerInbound: () => {
      throw new Error("not implemented");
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
          appError("invalid_state", `VoxAI has no telephony adapter for ${provider}.`, {
            details: { provider },
            retryable: false,
          }),
        );
      }

      const fromNumber = body.fromNumber;
      if (fromNumber === undefined) {
        // Resolving the agent's bound number needs a `phone_number` lookup by agent, which
        // nothing in the store layer offers yet. Reported plainly rather than guessed at:
        // dialling from the wrong number is worse than refusing.
        return err(
          appError(
            "invalid_input",
            "This call needs a fromNumber. Resolving the agent's bound number is not implemented yet.",
            { retryable: false },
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

    admitMedia: () => {
      throw new Error("not implemented");
    },
  };
}
