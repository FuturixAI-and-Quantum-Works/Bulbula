/**
 * Idempotency keys, derived rather than generated.
 *
 * This is the file the whole service is organised around, so the reasoning belongs
 * here rather than scattered across five handlers.
 *
 * ## The rule
 *
 * **A key is a pure function of the work, never of the moment.** `randomUUID()` and
 * `Date.now()` are both banned from every function below, and the ban is the entire
 * point: a key containing either is unique per *attempt*, which deduplicates
 * nothing. Two scheduler ticks, or one job retried after a partial failure, must
 * compute the identical string — otherwise the second one places a second call or
 * writes a second charge.
 *
 * ## Where the guarantee actually lives
 *
 * Not here. These functions only produce strings; the enforcement is a uniqueness
 * constraint in Postgres, which is the only component in the system that can decide
 * a race:
 *
 * - `call_idempotency_key` — unique on `(workspace_id, idempotency_key)`. The
 *   engine's `POST /calls` takes our key, so two identical requests return the same
 *   call and dial the recipient once.
 * - `ledger_entry_idempotency_key` — unique on `(workspace_id, idempotency_key)`.
 *   A duplicated charge is a refund and an apology, per that table's own comment.
 * - `campaign_contact.status` — the claim transition `pending -> dialing` is a
 *   conditional `UPDATE ... WHERE status = 'pending'`, so exactly one worker's
 *   update matches and the row count says which.
 *
 * A queue-level dedupe key (`EnqueueOptions.idempotencyKey`) is a cheap first line
 * that avoids the duplicate work, not a correctness guarantee — its window is
 * finite and it cannot survive a broker restart. Everything that must not happen
 * twice is also gated by one of the constraints above.
 *
 * ## Why keys are namespaced by hand rather than hashed
 *
 * Every key here is a readable, prefixed string like
 * `campaign-call:<campaignId>:<contactId>:3`. A hash would be shorter and would
 * hide the one property worth being able to eyeball in a support ticket: which
 * attempt of which contact of which campaign a charge belongs to. The columns are
 * `text` with no length limit, so brevity buys nothing.
 */

/**
 * The key for one attempt at one campaign contact.
 *
 * `attemptNumber` is in the key on purpose, and it is the subtle part. Including it
 * means a *legitimate retry* — attempt 2 after a no-answer — is a different call
 * rather than being deduplicated into attempt 1, which is what would happen if the
 * key were just `<campaignId>:<contactId>`. Excluding it would make the campaign
 * unable to retry anyone.
 *
 * The safety that remains comes from where the number originates: it is
 * `campaignContact.attempts`, incremented in the same conditional `UPDATE` that
 * claims the contact. So two workers racing the same contact cannot both compute
 * attempt 2 — only one claim succeeds, and only that worker proceeds to dial.
 */
export function campaignCallKey(params: {
  readonly campaignId: string;
  readonly contactId: string;
  readonly attemptNumber: number;
}): string {
  return `campaign-call:${params.campaignId}:${params.contactId}:${params.attemptNumber}`;
}

/**
 * The key for a scheduled one-off call the scheduler places.
 *
 * Distinct prefix from a campaign call so a contact that exists in both a campaign
 * and a manual schedule cannot collide.
 */
export function scheduledCallKey(params: {
  readonly callId: string;
  readonly attemptNumber: number;
}): string {
  return `scheduled-call:${params.callId}:${params.attemptNumber}`;
}

/**
 * The key for a per-call charge on the ledger.
 *
 * One charge per call, ever. Not per attempt: a retry is a separate `call` row with
 * its own id, so the call id alone is sufficient and adding an attempt number would
 * let the same call be charged twice.
 */
export function callChargeKey(callId: string): string {
  return `call-charge:${callId}`;
}

/**
 * The key for a webhook delivery.
 *
 * Includes `event` because one call legitimately produces several deliveries — a
 * `call.completed` when it ends and a `call.analyzed` once extraction finishes — and
 * keying on the call alone would drop the second.
 *
 * Excludes the attempt number, which is the opposite choice from
 * `campaignCallKey` and for the opposite reason: a webhook retry is *the same
 * delivery again*, so the customer should be able to recognise it as a duplicate and
 * discard it. This key is what we send in the signature header for that purpose.
 */
export function webhookDeliveryKey(params: {
  readonly callId: string;
  readonly event: string;
}): string {
  return `webhook:${params.callId}:${params.event}`;
}

/**
 * The key for a usage rollup.
 *
 * A day plus an optional tenant. The rollup itself is an upsert and therefore
 * idempotent regardless, so this key exists to suppress redundant *work* rather than
 * to prevent double-writing — the scheduler enqueues the same day's rollup every
 * five minutes, and running it 288 times a day is waste, not corruption.
 */
export function usageRollupKey(params: {
  readonly day: string;
  readonly workspaceId?: string | undefined;
}): string {
  return params.workspaceId === undefined
    ? `usage-rollup:${params.day}`
    : `usage-rollup:${params.day}:${params.workspaceId}`;
}

/**
 * The key for fetching one call's recording.
 *
 * Keyed on the call, not the URL: a provider can hand out a different URL for the
 * same recording, and keying on the URL would download it twice into two S3 objects.
 */
export function recordingFetchKey(callId: string): string {
  return `recording:${callId}`;
}

/**
 * The storage key a recording lands on in S3.
 *
 * Not an idempotency key in the queue sense, but derived by the same rule and for
 * the same reason: a deterministic object key makes the upload itself idempotent.
 * Re-running the job overwrites the same object rather than accumulating
 * `recording-1.mp3`, `recording-2.mp3` for one call.
 *
 * Workspace-prefixed so a bucket listing is scoped per tenant, and so a lifecycle
 * rule or a deletion request can operate on one customer's prefix.
 */
export function recordingStorageKey(params: {
  readonly workspaceId: string;
  readonly callId: string;
  /** From the provider's content type. Defaults to mp3, which every carrier serves. */
  readonly extension?: string;
}): string {
  return `recordings/${params.workspaceId}/${params.callId}.${params.extension ?? "mp3"}`;
}

/**
 * The key for ingesting one knowledge source.
 *
 * Keyed on the source rather than the knowledge base, because a base has many
 * sources and each is ingested independently. Re-ingestion is made safe by the
 * handler deleting the source's existing chunks inside the same transaction that
 * writes the new ones, not by this key.
 */
export function knowledgeIngestKey(sourceId: string): string {
  return `kb-ingest:${sourceId}`;
}

/**
 * The key for a campaign run.
 *
 * The campaign id alone. A campaign is a single long-running walk over its contacts,
 * so a second concurrent runner is never wanted — and unlike the call keys, there is
 * no attempt number that should make one legitimate. Two ticks noticing the same due
 * campaign collapse to one job.
 */
export function campaignRunKey(campaignId: string): string {
  return `campaign-run:${campaignId}`;
}
