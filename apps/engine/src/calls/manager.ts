import { appError, audioProfileFor, err, isTerminalStatus, ok, type Result } from "@voxai/core";
import { getCredential } from "@voxai/db";
import {
  guardedMcpTransport,
  telephonyFor,
  telephonyWebhookUrl,
  type MediaSession,
} from "@voxai/providers";
import { prepareGreeting } from "../conversation/greeting-audio.js";
import { fillVariables } from "../conversation/prompt.js";
import { providersForCall } from "../conversation/providers.js";
import { guardedToolFetch } from "../conversation/tool-fetch.js";
import { loadToolSources } from "../conversation/tool-sources.js";
import { runSession, type CallControl } from "../conversation/session.js";
import type { Env } from "../env.js";
import { log, logError } from "../log.js";
import { loadPinnedVersion } from "../store/agent.js";
import { loadCampaignBrief } from "../store/campaign.js";
import {
  failCall,
  finaliseCall,
  recordLiveProviderCallId,
  recordMediaConnected,
  type CallRow,
} from "../store/call.js";

/**
 * The live calls this instance is running, and the lifecycle around them.
 *
 * ## Why a registry exists at all
 *
 * Three things need to know about calls in flight, and none of them can work it out from
 * the sockets:
 *
 * 1. **Draining.** `render.yaml` allows 240 seconds of shutdown, and the reason is written
 *    there: "a call in progress needs time to say goodbye and flush its transcript rather
 *    than dropping mid-sentence". That requires knowing which calls exist and being able to
 *    wait for them.
 * 2. **Admission control.** A voice call holds a socket and three provider sessions for
 *    minutes. Past a few hundred, event-loop latency becomes audible jitter on *every* call,
 *    so refusing the next one is better than degrading all of them.
 * 3. **Refusing new work immediately on SIGTERM.** The moment we start draining we must stop
 *    accepting calls, or the drain window is spent on calls that only just started.
 *
 * ## One provider failure must not take the process down
 *
 * Every call runs in its own task with its own error boundary. `runCall` never throws: a
 * provider that fails mid-call ends that call and writes its record, and the other calls on
 * the instance do not notice. That is the difference between one dropped call and every
 * concurrent call dropping together.
 */

/**
 * The final call record, as a mutable draft.
 *
 * Taken off `finaliseCall`'s own signature rather than restated, so a new column cannot be
 * silently dropped here. Mutable so `errorMessage` can be assigned only when present, which
 * is the only way to leave it genuinely absent under `exactOptionalPropertyTypes`.
 */
type FinaliseParams = {
  -readonly [Key in keyof Parameters<typeof finaliseCall>[0]]: Parameters<
    typeof finaliseCall
  >[0][Key];
};

/** A call this instance is running. */
type LiveCall = {
  readonly callId: string;
  readonly workspaceId: string;
  /** Aborted to stop the call: shutdown, or an operator cancelling it. */
  readonly controller: AbortController;
  /** Resolves when the call has finished and its record is written. */
  readonly finished: Promise<void>;
};

export class CallManager {
  private readonly env: Env;
  private readonly live = new Map<string, LiveCall>();
  private draining = false;

  constructor(env: Env) {
    this.env = env;
  }

  get activeCount(): number {
    return this.live.size;
  }

  get isDraining(): boolean {
    return this.draining;
  }

  /**
   * Whether a new call may start.
   *
   * Two reasons to refuse, reported separately because they mean different things to the
   * caller: draining is temporary and another instance can take the call, whereas being at
   * capacity means this instance needs company.
   */
  admits(): Result<void> {
    if (this.draining) {
      return err(
        appError(
          "invalid_state",
          "This engine instance is shutting down and is not accepting new calls.",
          { retryable: true },
        ),
      );
    }
    if (this.live.size >= this.env.MAX_CONCURRENT_CALLS) {
      return err(
        appError("rate_limited", "This engine instance is at its concurrent call limit.", {
          details: { activeCalls: this.live.size },
          retryable: true,
        }),
      );
    }
    return ok(undefined);
  }

  /** Whether a call is already running here, so a second media socket is refused. */
  has(callId: string): boolean {
    return this.live.has(callId);
  }

  /**
   * Starts a call on an attached media session.
   *
   * Returns immediately: the call runs as a background task, because the media socket's
   * upgrade handler cannot wait several minutes for a conversation to finish. The task is
   * registered first so a SIGTERM arriving one tick later still finds it.
   */
  start(params: { readonly call: CallRow; readonly media: MediaSession }): Result<void> {
    const callId = params.call.id;
    const admitted = this.admits();
    if (!admitted.ok) return admitted;
    if (this.live.has(callId)) {
      return err(
        appError("conflict", "This call already has a media stream attached.", {
          details: { callId },
          retryable: false,
        }),
      );
    }

    const controller = new AbortController();

    // Registered before the task starts, with a placeholder that is replaced below. The
    // ordering matters for draining: a call that is running but not yet in the map would be
    // cut off by a shutdown that thought the instance was idle.
    const live: LiveCall = {
      callId,
      workspaceId: params.call.workspaceId,
      controller,
      finished: Promise.resolve(),
    };
    this.live.set(callId, live);

    const finished = this.runCall({
      call: params.call,
      media: params.media,
      controller,
    }).finally(() => {
      this.live.delete(callId);
    });

    this.live.set(callId, { ...live, finished });
    return ok(undefined);
  }

  /**
   * Runs one call to completion.
   *
   * The error boundary for the whole conversation. Nothing here rethrows: a failure becomes
   * a `failed` call row with a message written for a user, and the process carries on
   * serving every other call.
   */
  private async runCall(params: {
    readonly call: CallRow;
    readonly media: MediaSession;
    readonly controller: AbortController;
  }): Promise<void> {
    const { call, media, controller } = params;
    const callId = call.id;

    try {
      const agent = await loadPinnedVersion({
        workspaceId: call.workspaceId,
        agentId: call.agentId,
        // The version the call pinned at setup, not the agent's current one. An edit
        // mid-call must not change the conversation in progress.
        version: call.agentVersion,
      });
      if (!agent.ok) {
        logError("A call's agent version could not be loaded.", agent.error, { callId });
        await failBeforeSession({
          callId,
          workspaceId: call.workspaceId,
          media,
          message: agent.error.message,
        });
        return;
      }

      const providers = await providersForCall(this.env, {
        workspaceId: call.workspaceId,
        config: agent.value.config,
      });
      if (!providers.ok) {
        // A missing key or an unimplemented provider. Reported as a failed call with the
        // user-facing message, which says which provider to reconnect.
        logError("A call's providers could not be resolved.", providers.error, { callId });
        await failBeforeSession({
          callId,
          workspaceId: call.workspaceId,
          media,
          message: providers.error.message,
        });
        return;
      }

      // The greeting made while an outbound call rang, or for an earlier call of this agent.
      // Started now when there is none, so it is synthesising while the rest is loaded.
      const mediaAudio = audioProfileFor(call.telephonyProvider);
      const preparedGreeting = prepareGreeting({
        callId,
        text: fillVariables(agent.value.config.conversation.welcomeMessage, call.variables),
        synthesizer: providers.value.synthesizer,
        config: agent.value.config.synthesizer,
        language: agent.value.config.primaryLanguage,
        audio: mediaAudio,
      });

      // Web search and MCP servers. Never fails the call: a missing one only removes its
      // tools, and `loadToolSources` logs which.
      const toolSources = await loadToolSources({
        workspaceId: call.workspaceId,
        callId,
        config: agent.value.config,
        outbound: { allowsPrivateNetworks: this.env.OUTBOUND_ALLOW_PRIVATE_NETWORKS },
      });

      // A campaign's call is told what the campaign is for and what to find out. Read
      // here, with the other per-call inputs, so it is fixed for the length of the call.
      const campaign =
        call.batchId === null
          ? null
          : await loadCampaignBrief({ workspaceId: call.workspaceId, campaignId: call.batchId });

      const connected = await recordMediaConnected({
        callId,
        workspaceId: call.workspaceId,
        direction: call.direction,
        status: call.status,
      });
      if (!connected.ok || isTerminalStatus(connected.value.status)) {
        // Cancelled between the upgrade's check and now, most often a browser test call
        // swept as abandoned. Running it would hold a conversation on a call the record
        // already calls finished.
        log.warn("A media stream connected to a call that has already ended.", { callId });
        await media.close();
        return;
      }

      log.info("A call started.", {
        callId,
        agentId: call.agentId,
        agentVersion: call.agentVersion,
        direction: call.direction,
      });

      const outcome = await runSession({
        callId,
        workspaceId: call.workspaceId,
        direction: call.direction,
        callerNumber:
          call.direction === "inbound"
            ? call.fromNumber
            : call.direction === "outbound"
              ? call.toNumber
              : null,
        config: agent.value.config,
        basePrompt: agent.value.systemPrompt,
        localizedPrompts: agent.value.localizedPrompts,
        variables: call.variables,
        campaign,
        tools: agent.value.tools,
        media,
        mediaAudio,
        preparedGreeting,
        providers: providers.value,
        callControl: this.callControlFor({
          call,
          recordCalls: agent.value.config.conversation.recordCalls,
          maxDurationSec: agent.value.config.conversation.maxDurationSec,
          signal: controller.signal,
        }),
        signal: controller.signal,
        fetch: guardedToolFetch({
          outbound: { allowsPrivateNetworks: this.env.OUTBOUND_ALLOW_PRIVATE_NETWORKS },
        }),
        toolSources,
        mcpTransport: guardedMcpTransport({
          allowsPrivateNetworks: this.env.OUTBOUND_ALLOW_PRIVATE_NETWORKS,
        }),
      });

      // Assigned rather than spread conditionally: `errorMessage` is genuinely absent on a
      // call that ended normally, and writing an explicit `undefined` into the column would
      // be a NULL that overwrites nothing — harmless here, but the rule holds the line for
      // the cases where it is not.
      const record: FinaliseParams = {
        callId,
        workspaceId: call.workspaceId,
        status: outcome.status,
        hangupReason: outcome.hangupReason,
        durationSec: outcome.durationSec,
        turnCount: outcome.turnCount,
        userInterruptedAgent: outcome.userInterruptedAgent,
        agentInterruptedUser: outcome.agentInterruptedUser,
        medianResponseMs: outcome.medianResponseMs,
        p95ResponseMs: outcome.p95ResponseMs,
        talkToListenRatio: outcome.talkToListenRatio,
        answeredByVoicemail: outcome.answeredByVoicemail,
        usage: outcome.usage,
      };
      if (outcome.errorMessage !== undefined) record.errorMessage = outcome.errorMessage;
      if (outcome.transferredTo !== undefined) record.transferredTo = outcome.transferredTo;

      await finaliseCall(record);
    } catch (cause) {
      // The last line of defence. Reaching here means a bug rather than a provider failure,
      // and the only wrong response would be letting it escape: an unhandled rejection in
      // Node takes the process down, and with it every other call on the instance.
      logError(
        "A call failed unexpectedly.",
        appError("internal", "The call ended because of an unexpected error.", {
          details: { callId },
          retryable: false,
          cause,
        }),
      );
      await media.close().catch(() => {
        // Already gone. Nothing left to do, and throwing here would defeat the boundary.
      });
    }
  }

  /**
   * The carrier operations a session may ask for, bound to one call.
   *
   * Credentials are read when an operation runs rather than up front: most calls never
   * transfer, and a browser call has no carrier credential to read at all.
   */
  private callControlFor(params: {
    readonly call: CallRow;
    readonly recordCalls: boolean;
    readonly maxDurationSec: number;
    readonly signal: AbortSignal;
  }): CallControl {
    const { call, signal } = params;
    const origin = this.env.PUBLIC_ENGINE_URL;
    const adapter = telephonyFor(call.telephonyProvider);
    const credentials = () =>
      getCredential({ workspaceId: call.workspaceId, provider: call.telephonyProvider });

    return {
      transfer: async ({ providerCallId, to, mode }) => {
        const liveId = providerCallId ?? call.providerCallId;
        if (adapter === undefined || liveId === null) {
          return err(
            appError("invalid_state", "This call has no carrier leg to transfer.", {
              details: { callId: call.id },
              retryable: false,
            }),
          );
        }
        const read = await credentials();
        if (!read.ok) return read;
        return adapter.transferCall({
          providerCallId: liveId,
          to,
          mode,
          engineOrigin: origin,
          credentials: read.value,
          signal,
        });
      },

      mediaStarted: (providerCallId) => {
        void this.onMediaStarted({ ...params, providerCallId, credentials });
      },
    };
  }

  /**
   * Stores the live call id, and starts recording on carriers that cannot be asked to when
   * dialling. Failures are logged rather than ending the call: a missing recording is worth
   * an alert, not a dropped caller.
   */
  private async onMediaStarted(params: {
    readonly call: CallRow;
    readonly recordCalls: boolean;
    readonly maxDurationSec: number;
    readonly signal: AbortSignal;
    readonly providerCallId: string;
    readonly credentials: () => ReturnType<typeof getCredential>;
  }): Promise<void> {
    const { call, providerCallId } = params;
    try {
      if (providerCallId !== call.providerCallId) {
        await recordLiveProviderCallId({
          callId: call.id,
          workspaceId: call.workspaceId,
          providerCallId,
        });
      }

      const startRecording = telephonyFor(call.telephonyProvider)?.startRecording;
      if (call.direction !== "outbound" || !params.recordCalls || startRecording === undefined) {
        return;
      }
      const read = await params.credentials();
      if (!read.ok) {
        logError("A recording could not be started.", read.error, { callId: call.id });
        return;
      }
      const started = await startRecording({
        providerCallId,
        credentials: read.value,
        maxDurationSec: params.maxDurationSec,
        callbackUrl: telephonyWebhookUrl(
          this.env.PUBLIC_ENGINE_URL,
          call.telephonyProvider,
          "status",
        ),
        signal: params.signal,
      });
      if (!started.ok) {
        logError("A recording could not be started.", started.error, { callId: call.id });
      }
    } catch (cause) {
      logError(
        "A call's live id could not be stored.",
        appError("internal", "The live call id was not recorded.", {
          details: { callId: call.id },
          retryable: true,
          cause,
        }),
      );
    }
  }

  /** Stops one call, for an operator cancelling it. */
  stop(callId: string): boolean {
    const live = this.live.get(callId);
    if (live === undefined) return false;
    live.controller.abort();
    return true;
  }

  /**
   * Refuses new calls, then waits for the ones in flight.
   *
   * The order is the whole point: `draining` is set synchronously, before anything is
   * awaited, so a call arriving in the same tick as the SIGTERM is refused rather than
   * started into a window that is already closing.
   *
   * Calls that outlast the window are aborted rather than abandoned. Aborting gives each
   * session's teardown a chance to write its final record; abandoning them means Render's
   * SIGKILL arrives mid-write and those calls are stuck in `in_progress` forever.
   */
  async drain(): Promise<void> {
    this.draining = true;

    if (this.live.size === 0) return;

    log.info("Draining calls before shutdown.", {
      activeCalls: this.live.size,
      timeoutSec: this.env.DRAIN_TIMEOUT_SEC,
    });

    const inFlight = [...this.live.values()];
    const allFinished = Promise.all(inFlight.map((call) => call.finished));

    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), this.env.DRAIN_TIMEOUT_SEC * 1_000);
    });

    const result = await Promise.race([allFinished.then(() => "finished" as const), deadline]);
    if (timer !== undefined) clearTimeout(timer);

    if (result === "finished") {
      log.info("All calls finished before the drain deadline.");
      return;
    }

    log.warn("The drain deadline passed; stopping the calls still in progress.", {
      activeCalls: this.live.size,
    });

    for (const call of this.live.values()) call.controller.abort();

    // A brief grace period for each session's teardown to write its final record. Bounded,
    // because Render's own ceiling is what actually ends the process and overrunning it
    // turns a clean stop into a SIGKILL.
    await Promise.race([allFinished, new Promise<void>((resolve) => setTimeout(resolve, 5_000))]);
  }
}

/**
 * Ends a call that failed before its conversation started, and says why.
 *
 * The record gets the user-facing message, and so does a client that can show it: without
 * the `ended` event a browser test call would connect and then simply drop, with the reason
 * only visible later in the call log.
 */
async function failBeforeSession(params: {
  readonly callId: string;
  readonly workspaceId: string;
  readonly media: MediaSession;
  readonly message: string;
}): Promise<void> {
  const { media, message } = params;
  await failCall({ callId: params.callId, workspaceId: params.workspaceId, message });
  await media.publish?.({
    event: "ended",
    ended: { status: "failed", hangupReason: "provider_failure", message },
  });
  await media.close();
}
