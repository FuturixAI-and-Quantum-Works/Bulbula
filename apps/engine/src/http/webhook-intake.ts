import { appError, err, ok, type Result } from "@voxai/core";
import type {
  Credentials,
  TelephonyAdapter,
  TelephonyWebhook,
  TelephonyWebhookKind,
  WebhookRouting,
} from "@voxai/providers";
import { log, logError } from "../log.js";
import type { applyProviderStatus, attachRecording } from "../store/call.js";

/**
 * Carrier webhook intake: route, look up credentials, verify, cross-check, dispatch.
 *
 * One module behind one function, written once against the `TelephonyAdapter` interface. The
 * adapter owns everything carrier-specific (which field names the call or number, how the body
 * is encoded, how it is signed, what its status words mean), so a new carrier is an adapter and
 * a registry entry, never a change here. The store is injected, so the whole sequence is tested
 * against a fake adapter and a fake store without a database or a socket.
 */

/** The store calls the intake needs, injected so it can be tested without a database. */
export type WebhookIntakeStore = {
  readonly workspaceForNumber: (dialled: string) => Promise<Result<string>>;
  readonly workspaceForCall: (params: {
    readonly providerCallId: string;
    readonly telephonyProvider: string;
  }) => Promise<Result<string>>;
  readonly credentialsFor: (params: {
    readonly workspaceId: string;
    readonly provider: string;
  }) => Promise<Result<Credentials>>;
  readonly applyProviderStatus: typeof applyProviderStatus;
  readonly attachRecording: typeof attachRecording;
};

export type WebhookOutcome =
  | {
      readonly kind: "answer_incoming";
      readonly workspaceId: string;
      readonly credentials: Credentials;
      readonly event: Extract<TelephonyWebhook, { type: "incoming_call" }>;
    }
  /** A status or recording was recorded, or matched no call. Answered 200 either way. */
  | { readonly kind: "acknowledged" };

/**
 * A carrier status change, as a mutable draft.
 *
 * Taken off `applyProviderStatus`'s own signature rather than restated, so a new field cannot
 * be silently dropped here.
 */
type StatusUpdate = {
  -readonly [Key in keyof Parameters<typeof applyProviderStatus>[0]]: Parameters<
    typeof applyProviderStatus
  >[0][Key];
};

/**
 * Receives one carrier webhook.
 *
 * The signature is verified before anything in the body is acted on, by the adapter. That
 * ordering is the adapter's own contract: "an unverified webhook is indistinguishable from an
 * attacker's POST, and these endpoints have to be public for the provider to reach them."
 */
export async function receiveWebhook(params: {
  readonly adapter: TelephonyAdapter;
  readonly endpoint: TelephonyWebhookKind;
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The public URL the carrier posted to; Twilio signs it. */
  readonly url: string;
  readonly store: WebhookIntakeStore;
}): Promise<Result<WebhookOutcome>> {
  const { adapter, endpoint, rawBody, headers, store } = params;
  const provider = adapter.providerId;

  // The credentials are needed to verify the signature, and the workspace is not known until
  // the body is parsed — which cannot happen before verification. The way out is the dialled
  // number: for an incoming call it identifies the workspace, and it is in the body. So the
  // body is read *without* trusting it, purely to find which workspace's auth token to
  // verify against, and nothing from it is acted on until the signature checks out.
  const routing = adapter.routeWebhook({ rawBody, headers, endpoint });
  if (routing === null) {
    return err(
      appError("invalid_input", "This webhook does not identify a call or a number.", {
        details: { provider },
        retryable: false,
      }),
    );
  }

  // Both failures are reported as `forbidden` rather than `not_found` or `credential_missing`:
  // an unauthenticated caller must not learn whether a number or call is ours or whether we
  // hold keys for it.
  const workspaceId = await workspaceFor(store, provider, routing);
  if (!workspaceId.ok) return err(notVerified(provider));
  const credentials = await store.credentialsFor({ workspaceId: workspaceId.value, provider });
  if (!credentials.ok) return err(notVerified(provider));

  const parsed = adapter.parseWebhook({
    rawBody,
    headers,
    credentials: credentials.value,
    url: params.url,
  });
  if (!parsed.ok) {
    // Never logged with the signature or body. `logError` cannot reach `cause`, which is
    // where the Zod error over the payload lives.
    logError("A webhook was rejected.", parsed.error, { provider });
    return parsed;
  }
  const event = parsed.value;

  // The workspace was chosen from the routing key, read before verification. Routing and
  // parsing now share the adapter's own reading of the body, so the two should always agree;
  // the check stays as defense in depth, because a request signed with one tenant's secret
  // must never be able to act on another tenant. So the verified event has to name the same
  // number or call the routing did, and everything after this is scoped to the workspace
  // whose secret verified it.
  if (!eventMatchesRouting(event, routing)) {
    logError(
      "A webhook was rejected.",
      appError(
        "forbidden",
        "The verified webhook names a different number or call than it was routed by.",
        { details: { provider }, retryable: false },
      ),
      { provider },
    );
    return err(notVerified(provider));
  }

  if (event.type === "incoming_call") {
    if (endpoint !== "incoming") {
      return err(
        appError("invalid_input", "This looks like an incoming call on the status endpoint.", {
          retryable: false,
        }),
      );
    }
    return ok({
      kind: "answer_incoming",
      workspaceId: workspaceId.value,
      credentials: credentials.value,
      event,
    });
  }

  if (event.type === "status") {
    // Assigned rather than spread conditionally: a `ringing` carries no duration, and an
    // explicit `undefined` in a Drizzle `set` writes SQL NULL — which would erase a duration
    // an earlier webhook already recorded.
    const update: StatusUpdate = {
      workspaceId: workspaceId.value,
      providerCallId: event.providerCallId,
      telephonyProvider: provider,
      status: adapter.callStatus(event.providerStatus),
    };
    if (event.durationSec !== undefined) update.durationSec = event.durationSec;
    if (event.recordingUrl !== undefined) update.recordingUrl = event.recordingUrl;

    const applied = await store.applyProviderStatus(update);

    if (!applied.ok) {
      // A status for a call we do not know is answered 200 rather than 404. Carriers retry
      // failed webhooks, and a call placed by another instance — or already reaped — is not
      // something a retry will fix.
      log.debug("A status webhook did not match a call.", { provider });
      return ok({ kind: "acknowledged" });
    }

    log.info("A call's status changed.", {
      provider,
      callId: applied.value.callId,
      status: applied.value.status,
    });
    return ok({ kind: "acknowledged" });
  }

  // `recording_ready`. Only the URL is stored here: the worker's reconciler fetches every
  // ended call that has one, which keeps the download off a request the carrier waits on.
  const attached = await store.attachRecording({
    workspaceId: workspaceId.value,
    providerCallId: event.providerCallId,
    telephonyProvider: provider,
    recordingUrl: event.recordingUrl,
  });
  if (!attached.ok) {
    // Answered 200 for the same reason as an unmatched status: a retry will not find it.
    log.debug("A recording webhook did not match a call.", { provider });
  }
  return ok({ kind: "acknowledged" });
}

/** The one answer to every request that does not verify, whatever the reason. */
function notVerified(provider: string) {
  return appError("forbidden", "This webhook could not be verified.", {
    details: { provider },
    retryable: false,
  });
}

/**
 * Resolves the workspace from whichever key the routing found.
 *
 * Two routes to a workspace, because the two webhook kinds carry different identifiers. An
 * inbound call names one of our numbers, which is unique platform-wide and therefore *is* the
 * tenant identifier. A status callback names the carrier's call id, which we stored when the
 * call was placed.
 */
function workspaceFor(
  store: WebhookIntakeStore,
  provider: string,
  routing: WebhookRouting,
): Promise<Result<string>> {
  if (routing.kind === "number") return store.workspaceForNumber(routing.dialled);
  return store.workspaceForCall({
    providerCallId: routing.providerCallId,
    telephonyProvider: provider,
  });
}

/**
 * Whether the verified event names the number or call the unverified routing chose.
 *
 * An incoming call must be for exactly the dialled number that picked the workspace. A
 * status routed by call id must be about that call. A status that arrived on the incoming
 * endpoint was routed by number and has no call id to compare; it is still confined to the
 * verifying workspace, because `applyProviderStatus` is scoped to it.
 */
function eventMatchesRouting(event: TelephonyWebhook, routing: WebhookRouting): boolean {
  if (event.type === "incoming_call") {
    return routing.kind === "number" && routing.dialled === event.to;
  }
  return routing.kind === "number" || routing.providerCallId === event.providerCallId;
}
