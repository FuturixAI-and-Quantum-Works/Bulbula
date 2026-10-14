import { getDb, schema } from "@voxai/db";
import {
  guardedFetch,
  type GuardedRequest,
  type OutboundPolicy,
  type ResolveHost,
} from "@voxai/providers";
import { and, eq } from "drizzle-orm";
import { webhookDeliveryKey } from "../idempotency";
import { type Logger } from "../observability/logger";
import type { DeliveredJob, JobOutcome, JobPayload } from "../queue/types";
import { deliveryHeaders } from "../webhook/signature";

/**
 * Delivering a call result to a customer's endpoint, signed.
 *
 * ## At-least-once, and why that is the right guarantee to offer
 *
 * Exactly-once delivery over HTTP does not exist: a 200 that never reaches us is
 * indistinguishable from a timeout, so any sender either risks dropping a delivery or
 * risks repeating one. Dropping is worse — a customer's CRM silently missing a call —
 * so this retries, and repeats are made harmless by giving the customer what they need
 * to deduplicate: an `x-voxai-delivery-id` header carrying a stable key derived from
 * the call and the event. Two deliveries of the same event carry the same id.
 *
 * That is the half of the contract we can enforce. The other half is the customer's,
 * and the header is what makes it possible rather than a suggestion.
 *
 * ## What is missing from the schema, and how this copes
 *
 * There is **no `webhook_endpoint` table and no delivery-attempt table** in
 * `packages/db`. That has two consequences worth stating rather than hiding:
 *
 * - The endpoint URL travels on the job payload, since there is nowhere to look it up.
 * - There is no reconciler. Every other job here can be rebuilt from database state if
 *   the queue loses it — a campaign from its pending contacts, a recording from a call
 *   with no storage key. A lost webhook delivery is simply lost, because nothing
 *   records that it was owed. This is the one durability gap in the service and it is
 *   a schema gap, not a queue one.
 *
 * ## The signature
 *
 * `webhook/signature.ts` owns the scheme and explains why the timestamp is inside the
 * signed string. What matters here: the body is serialised **once** and the exact same
 * string is both signed and sent. Serialising twice — once to sign, once to send —
 * produces two different byte sequences whenever key order differs, and the customer's
 * verification then fails intermittently in a way that is very hard to attribute.
 *
 * ## Where a delivery may go
 *
 * The endpoint URL is a workspace admin's choice, so the POST goes through the guarded
 * fetch, which refuses private, loopback and link-local addresses. Deliveries do not
 * follow redirects, so an endpoint cannot bounce a signed payload to an internal host, and
 * a 3xx dead-letters like any other 4xx-class rejection.
 */

/** Ceiling on one delivery attempt. A customer's endpoint is not our latency budget. */
const DELIVERY_TIMEOUT_MS = 15_000;

/** Only the status is read, so a large reply is refused rather than downloaded. */
const WEBHOOK_RESPONSE_MAX_BYTES = 64 * 1024;

/** A mutable `GuardedRequest`, so the test seam can be left genuinely absent. */
type GuardedRequestDraft = {
  -readonly [Key in keyof GuardedRequest]: GuardedRequest[Key];
};

export type WebhookDeliverDependencies = {
  readonly logger: Logger;
  /**
   * Falls back to `WEBHOOK_SIGNING_SECRET` when a workspace has no per-endpoint
   * secret, which it currently never does — there is nowhere to store one.
   */
  readonly signingSecret: string | undefined;
  readonly now: () => Date;
  readonly outbound: OutboundPolicy;
  /** Injected by tests; production uses DNS. */
  readonly resolveHost?: ResolveHost;
};

export function createWebhookDeliverHandler(
  dependencies: WebhookDeliverDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function deliver(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "webhook.deliver") {
      return { status: "dead_letter", reason: "wrong job kind routed to webhook delivery" };
    }
    const payload: JobPayload<"webhook.deliver"> = delivered.job.payload;
    const { workspaceId, callId, endpointUrl, event } = payload;

    const logger = dependencies.logger.child({
      job: "webhook.deliver",
      workspaceId,
      callId,
      event,
      attempt: delivered.attempt,
    });

    const secret = dependencies.signingSecret;
    if (secret === undefined) {
      // Refused rather than sent unsigned. An unsigned webhook is indistinguishable
      // from an attacker's POST at the customer's end — the same reasoning
      // `TelephonyAdapter.parseWebhook` gives for never falling back to trusting an
      // unsigned request, applied in the outbound direction.
      logger.error("no webhook signing secret configured; refusing to send unsigned");
      return { status: "dead_letter", reason: "no signing secret configured" };
    }

    let target: URL;
    try {
      target = new URL(endpointUrl);
    } catch {
      return { status: "dead_letter", reason: "endpoint is not a valid URL" };
    }

    const body = await buildPayload({ workspaceId, callId, event });
    if (body === null) {
      return { status: "dead_letter", reason: "call not found in workspace" };
    }

    // Serialised once. The same string is signed and sent — see this module's header.
    const serialised = JSON.stringify(body);

    const deliveryId = webhookDeliveryKey({ callId, event });
    const timestampSeconds = Math.floor(dependencies.now().getTime() / 1000);

    const headers = deliveryHeaders({
      secret,
      body: serialised,
      timestampSeconds,
      deliveryId,
      event,
    });

    const request: GuardedRequestDraft = {
      url: endpointUrl,
      method: "POST",
      headers,
      body: serialised,
      timeoutMs: DELIVERY_TIMEOUT_MS,
      maxBytes: WEBHOOK_RESPONSE_MAX_BYTES,
      maxRedirects: 0,
      policy: dependencies.outbound,
    };
    if (dependencies.resolveHost !== undefined) request.resolveHost = dependencies.resolveHost;

    const delivery = await guardedFetch(request);
    if (!delivery.ok) {
      // The host and the code, not the URL, and certainly not the headers — one of which
      // is a valid authentication token for this exact body.
      logger.warn("webhook delivery failed", { host: target.host, code: delivery.error.code });
      return delivery.error.retryable
        ? { status: "retry", reason: delivery.error.code }
        : { status: "dead_letter", reason: delivery.error.code };
    }
    const response = delivery.value;

    if (response.ok) {
      logger.info("webhook delivered", { host: target.host, status: response.status });
      return { status: "completed" };
    }

    // 410 Gone is the one status that means "stop sending", and honouring it is what
    // separates a good sender from one that hammers a decommissioned endpoint for
    // days. Every other 4xx also dead-letters: the customer's endpoint rejected a
    // well-formed request, and repeating it unchanged will be rejected identically.
    if (response.status === 410) {
      logger.warn("endpoint reported gone; not retrying", { host: target.host });
      return { status: "dead_letter", reason: "endpoint returned 410 Gone" };
    }

    const retryable =
      response.status === 429 || (response.status >= 500 && response.status !== 501);

    logger.warn("webhook rejected", { host: target.host, status: response.status, retryable });

    return retryable
      ? { status: "retry", reason: `endpoint returned ${response.status}` }
      : { status: "dead_letter", reason: `endpoint returned ${response.status}` };
  };
}

/** What a customer receives. Flat, stable, and free of anything internal. */
type WebhookBody = {
  readonly event: string;
  readonly deliveryId: string;
  readonly call: {
    readonly id: string;
    readonly agentId: string;
    readonly status: string;
    readonly direction: string;
    readonly fromNumber: string | null;
    readonly toNumber: string | null;
    readonly durationSec: number;
    readonly hangupReason: string | null;
    readonly summary: string | null;
    readonly variables: Readonly<Record<string, string>>;
    readonly startedAt: string | null;
    readonly endedAt: string | null;
  };
};

/**
 * Builds the delivered payload from the call.
 *
 * Workspace-scoped, which here is preventing a real leak rather than being defensive:
 * a job payload pairing one tenant's `workspaceId` with another's `callId` would
 * otherwise POST a stranger's call — phone numbers, summary, and all — to this
 * customer's endpoint.
 *
 * Deliberately excludes `providerCallId`, `agentVersion`, and the internal idempotency
 * key.
 */
async function buildPayload(params: {
  readonly workspaceId: string;
  readonly callId: string;
  readonly event: string;
}): Promise<WebhookBody | null> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.call.id,
      agentId: schema.call.agentId,
      status: schema.call.status,
      direction: schema.call.direction,
      fromNumber: schema.call.fromNumber,
      toNumber: schema.call.toNumber,
      durationSec: schema.call.durationSec,
      hangupReason: schema.call.hangupReason,
      summary: schema.call.summary,
      variables: schema.call.variables,
      startedAt: schema.call.startedAt,
      endedAt: schema.call.endedAt,
    })
    .from(schema.call)
    .where(and(eq(schema.call.id, params.callId), eq(schema.call.workspaceId, params.workspaceId)))
    .limit(1);

  const call = rows[0];
  if (call === undefined) return null;

  return {
    event: params.event,
    deliveryId: webhookDeliveryKey({ callId: params.callId, event: params.event }),
    call: {
      id: call.id,
      agentId: call.agentId,
      status: call.status,
      direction: call.direction,
      fromNumber: call.fromNumber,
      toNumber: call.toNumber,
      durationSec: call.durationSec,
      hangupReason: call.hangupReason,
      summary: call.summary,
      variables: call.variables,
      startedAt: call.startedAt?.toISOString() ?? null,
      endedAt: call.endedAt?.toISOString() ?? null,
    },
  };
}
