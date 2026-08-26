import { getCredential, getDb, schema } from "@voxai/db";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { StorageClient } from "../clients/storage-client";
import { recordingStorageKey } from "../idempotency";
import { errorFields, type Logger } from "../observability/logger";
import type { DeliveredJob, JobOutcome, JobPayload } from "../queue/types";

/**
 * Downloading a finished call's recording and storing it ourselves.
 *
 * ## Why this is the most time-sensitive job in the service
 *
 * Carriers delete recordings after a retention window — days on some plans, hours on
 * others. Every other job here can be retried tomorrow with the same result; this one
 * has a deadline, and missing it destroys data that cannot be recovered. That shapes
 * two decisions:
 *
 * - **`defaultAttempts["recording.fetch"]` is 8**, the highest of any kind, and
 *   `backoffMs` is capped at ten minutes specifically so eight attempts finish inside
 *   about an hour rather than spreading over a day.
 * - **A missing recording is not a retryable failure.** A 404 from the provider means
 *   the window has already closed, and retrying cannot bring the file back. It
 *   dead-letters immediately so the alert is about the retention window rather than
 *   about a flaky download.
 *
 * ## Idempotency
 *
 * The S3 key is derived — `recordings/<workspace>/<call>.<ext>` — so a re-run
 * overwrites the same object rather than accumulating duplicates. The database write
 * that follows is conditional on `recording_storage_key IS NULL`, so a second job that
 * loses the race does not overwrite a key another worker wrote.
 *
 * Storing before writing the key means the failure mode is an orphaned S3 object, not a
 * database row pointing at nothing. An orphan costs a fraction of a cent and is
 * cleaned up by a lifecycle rule; a dangling pointer breaks the call detail page.
 */

/**
 * Ceiling on the download.
 *
 * Long, because a sixty-minute call's recording is tens of megabytes over a carrier's
 * CDN. Still bounded so one stalled transfer cannot hold a worker slot indefinitely.
 */
const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Ceiling on a recording's size. A file past this is a provider bug, not a call. */
const MAX_RECORDING_BYTES = 500 * 1024 * 1024;

export type RecordingFetchDependencies = {
  readonly logger: Logger;
  /** Null when storage is unconfigured, which makes this job unrunnable. */
  readonly storage: StorageClient | null;
  readonly fetchImpl?: typeof fetch;
};

export function createRecordingFetchHandler(
  dependencies: RecordingFetchDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function fetchRecording(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "recording.fetch") {
      return { status: "dead_letter", reason: "wrong job kind routed to recording fetch" };
    }
    const payload: JobPayload<"recording.fetch"> = delivered.job.payload;
    const { workspaceId, callId, recordingUrl } = payload;

    const logger = dependencies.logger.child({
      job: "recording.fetch",
      workspaceId,
      callId,
      attempt: delivered.attempt,
    });

    const storage = dependencies.storage;
    if (storage === null) {
      // Not retryable within this process: configuration will not appear mid-run. Dead-
      // lettered loudly, because the alternative is silently losing recordings until
      // someone notices the storage variables were never set.
      logger.error("object storage is not configured; cannot store recordings");
      return { status: "dead_letter", reason: "object storage not configured" };
    }

    const db = getDb();

    const rows = await db
      .select({
        provider: schema.call.telephonyProvider,
        storageKey: schema.call.recordingStorageKey,
      })
      .from(schema.call)
      .where(and(eq(schema.call.id, callId), eq(schema.call.workspaceId, workspaceId)))
      .limit(1);

    const call = rows[0];
    if (call === undefined) {
      return { status: "dead_letter", reason: "call not found in workspace" };
    }

    if (call.storageKey !== null) {
      // Already fetched. The normal duplicate under at-least-once delivery, and the
      // cheap check that avoids re-downloading tens of megabytes.
      return { status: "skipped", reason: "recording already stored" };
    }

    // --- authenticate ------------------------------------------------------
    // Most carriers put recordings behind the same credentials as their API, so the
    // download needs the workspace's own key. Read through `getCredential`, the only
    // sanctioned path; the value is used to build one header and never logged.
    const headers: Record<string, string> = {};
    const credential = await getCredential({ workspaceId, provider: call.provider });
    if (credential.ok) {
      const authHeader = basicAuthFor(call.provider, credential.value);
      if (authHeader !== null) {
        headers.authorization = authHeader;
      }
    } else if (credential.error.code !== "credential_missing") {
      logger.warn("could not read the telephony credential", errorFields(credential.error));
    }
    // A missing credential is not fatal here: some providers issue pre-signed
    // recording URLs that need no auth at all, and the download itself will report a
    // 401 if this one did not.

    // --- download ----------------------------------------------------------
    const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
    let response: Response;
    try {
      response = await (dependencies.fetchImpl ?? fetch)(recordingUrl, {
        headers,
        signal: timeout,
      });
    } catch (cause) {
      const timedOut = timeout.aborted;
      logger.warn("recording download failed", {
        // The host, never the URL: a pre-signed recording URL contains a token in its
        // query string, so logging the URL logs a credential.
        host: safeHost(recordingUrl),
        timedOut,
      });
      void cause;
      return { status: "retry", reason: timedOut ? "download timed out" : "download failed" };
    }

    if (response.status === 404 || response.status === 410) {
      // The retention window has closed. No number of retries recovers the file, so
      // this is recorded as permanent rather than burning seven more attempts.
      logger.error("recording no longer available at the provider", {
        host: safeHost(recordingUrl),
        status: response.status,
        provider: call.provider,
      });
      return { status: "dead_letter", reason: "recording deleted by provider" };
    }

    if (!response.ok) {
      const retryable =
        response.status === 429 || (response.status >= 500 && response.status !== 501);
      logger.warn("provider refused the recording download", {
        host: safeHost(recordingUrl),
        status: response.status,
        provider: call.provider,
      });
      return retryable
        ? { status: "retry", reason: `provider returned ${response.status}` }
        : { status: "dead_letter", reason: `provider returned ${response.status}` };
    }

    const declaredLength = Number.parseInt(response.headers.get("content-length") ?? "", 10);
    if (Number.isSafeInteger(declaredLength) && declaredLength > MAX_RECORDING_BYTES) {
      return { status: "dead_letter", reason: "recording exceeds the size limit" };
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) {
      // A zero-byte body with a 200 happens on some carriers while the recording is
      // still being assembled, so this is worth another attempt.
      return { status: "retry", reason: "provider returned an empty recording" };
    }
    if (bytes.byteLength > MAX_RECORDING_BYTES) {
      return { status: "dead_letter", reason: "recording exceeds the size limit" };
    }

    const contentType = response.headers.get("content-type") ?? "audio/mpeg";
    const key = recordingStorageKey({
      workspaceId,
      callId,
      extension: extensionFor(contentType),
    });

    // --- store -------------------------------------------------------------
    const stored = await storage.put({ key, body: bytes, contentType });
    if (!stored.ok) {
      logger.warn("could not store the recording", errorFields(stored.error));
      return stored.error.retryable
        ? { status: "retry", reason: "storage write failed" }
        : { status: "dead_letter", reason: "storage write failed" };
    }

    // --- record ------------------------------------------------------------
    // Conditional on the column still being null, so two workers that both downloaded
    // do not overwrite each other's key. They wrote the same deterministic key anyway,
    // which is why losing this race is harmless.
    const updated = await db
      .update(schema.call)
      .set({ recordingStorageKey: key, recordingBytes: bytes.byteLength })
      .where(
        and(
          eq(schema.call.id, callId),
          eq(schema.call.workspaceId, workspaceId),
          isNull(schema.call.recordingStorageKey),
        ),
      )
      .returning({ id: schema.call.id });

    if (updated.length === 0) {
      return { status: "skipped", reason: "another worker stored this recording first" };
    }

    logger.info("recording stored", {
      byteSize: bytes.byteLength,
      contentType,
      provider: call.provider,
    });

    return { status: "completed" };
  };
}

/**
 * The `Authorization` header for a provider's recording endpoint.
 *
 * Only the two telephony providers in the registry, both of which use HTTP basic auth
 * over their account identifier and token. Returns `null` for anything else rather
 * than guessing a scheme — a wrong header is indistinguishable from no header at the
 * server, and guessing would mask a provider that needs something different.
 *
 * The credential values are used to build the header and are never returned, logged,
 * or put in an error.
 */
function basicAuthFor(provider: string, fields: Readonly<Record<string, string>>): string | null {
  const pair =
    provider === "twilio"
      ? { user: fields.accountSid, secret: fields.authToken }
      : provider === "plivo"
        ? { user: fields.authId, secret: fields.authToken }
        : null;

  if (pair === null || pair.user === undefined || pair.secret === undefined) return null;
  return `Basic ${Buffer.from(`${pair.user}:${pair.secret}`).toString("base64")}`;
}

/**
 * A file extension for a content type.
 *
 * Kept in the storage key so an object served straight from a bucket gets the right
 * type from a CDN that infers it from the extension.
 */
function extensionFor(contentType: string): string {
  const type = contentType.toLowerCase();
  if (type.includes("wav")) return "wav";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("mp4") || type.includes("m4a")) return "m4a";
  return "mp3";
}

/**
 * The host from a URL, for a log line.
 *
 * Never the full URL: a pre-signed recording URL carries its authorisation in the
 * query string, so logging it logs a credential that is valid until it expires.
 */
function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unparseable";
  }
}

/**
 * Finds calls whose recording has not been stored yet.
 *
 * The reconciler for this job. A recording enqueued by the engine and lost to a worker
 * restart would otherwise sit unfetched until the provider deleted it, and the queue
 * cannot be the thing that notices — the whole point is that the queue may have lost
 * it. So the scheduler asks the database instead.
 *
 * Not workspace-scoped, because this runs across all tenants by design; every row it
 * returns carries its own `workspaceId`, which the enqueued job then uses to scope
 * everything it does.
 */
export async function findRecordingsToFetch(params: { readonly limit: number }): Promise<
  readonly {
    readonly workspaceId: string;
    readonly callId: string;
    readonly recordingUrl: string;
  }[]
> {
  const db = getDb();
  const rows = await db
    .select({
      workspaceId: schema.call.workspaceId,
      callId: schema.call.id,
      recordingUrl: schema.call.recordingUrl,
    })
    .from(schema.call)
    .where(
      and(
        isNotNull(schema.call.recordingUrl),
        isNull(schema.call.recordingStorageKey),
        // Only finished calls. A recording URL on a live call is not complete yet.
        isNotNull(schema.call.endedAt),
      ),
    )
    // Oldest first: those are the ones closest to their retention deadline.
    .orderBy(schema.call.endedAt)
    .limit(params.limit);

  const pending: { workspaceId: string; callId: string; recordingUrl: string }[] = [];
  for (const row of rows) {
    if (row.recordingUrl === null) continue;
    pending.push({
      workspaceId: row.workspaceId,
      callId: row.callId,
      recordingUrl: row.recordingUrl,
    });
  }
  return pending;
}
