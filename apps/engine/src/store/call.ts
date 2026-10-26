import { and, count, eq, gt, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import {
  appError,
  callAnalyzeKey,
  err,
  isTerminalStatus,
  ok,
  type CallDirection,
  type CallStatus,
  type CallUsage,
  type HangupReason,
  type JsonValue,
  type Result,
  type ToolInvocation,
  type TurnLatency,
  type TurnRole,
} from "@voxai/core";
import { enqueueJob, getDb, schema } from "@voxai/db";
import { z } from "zod";
import { log, logError } from "../log.js";
import { initialStatus, transitionFor, type CallEvent } from "./call-transitions.js";

/**
 * Reading and writing the call row and its transcript.
 *
 * ## Why turns are written as they finalise, not at the end
 *
 * A call that crashes must not lose its transcript. That is not a hypothetical: the engine
 * holds a socket open for minutes, and a deploy, an OOM, or a provider taking down the
 * process ends it mid-conversation. Buffering forty turns in memory and flushing on hangup
 * means the calls most worth reading — the ones that went wrong — are the ones with no
 * transcript.
 *
 * So each turn is inserted the moment it finalises. `transcript_turn` is described in the
 * schema as "the highest-volume table in the product", and this is the write path that
 * makes it so.
 *
 * ## Why every write is workspace-scoped
 *
 * A call row's primary key is a UUID, so `where id = $1` would be *correct*. It is still
 * written with the workspace predicate, because correctness that depends on a UUID being
 * unguessable is one refactor away from an IDOR, and the index covers it anyway.
 */

/** A turn ready to be persisted. */
export type TurnRecord = {
  readonly callId: string;
  readonly sequence: number;
  readonly role: TurnRole;
  readonly text: string;
  /** Milliseconds from call start, so a turn lines up with the recording. */
  readonly startMs: number;
  readonly endMs: number;
  readonly interrupted: boolean;
  /** Present on agent turns, and only when all four stages were measured. */
  readonly latency?: TurnLatency;
  readonly toolCalls?: readonly ToolInvocation[];
  readonly confidence?: number;
  readonly language?: string;
};

/**
 * Appends one turn.
 *
 * `onConflictDoNothing` against `transcript_turn_call_sequence_key`, which makes this
 * idempotent on retry. Without it, a write that succeeded but whose acknowledgement was
 * lost gets retried and fails the unique index, and the error handling then has to
 * distinguish "already written" from "genuinely broken" at the worst possible moment.
 *
 * Never throws. A transcript write failing must not end a call that is otherwise fine:
 * the caller is mid-conversation, and losing one turn is a smaller harm than dropping the
 * line. Failures are logged and swallowed deliberately, which is the one place in this
 * service where that is the right call.
 */
export async function appendTurn(turn: TurnRecord): Promise<void> {
  const db = getDb();

  const latency = turn.latency ?? null;

  try {
    await db
      .insert(schema.transcriptTurn)
      .values({
        callId: turn.callId,
        sequence: turn.sequence,
        role: turn.role,
        text: turn.text,
        startMs: Math.max(0, Math.round(turn.startMs)),
        endMs: Math.max(0, Math.round(turn.endMs)),
        interrupted: turn.interrupted,
        latencyTranscriberMs: latency?.transcriberMs ?? null,
        latencyLlmMs: latency?.llmMs ?? null,
        latencySynthesizerMs: latency?.synthesizerMs ?? null,
        latencyTotalMs: latency?.totalMs ?? null,
        // `toolCalls` is a `JsonValue[]` column. `ToolInvocation` is structurally a JSON
        // object, but TypeScript will not accept the readonly array as one without help,
        // so it goes through a round-trip that also strips any `undefined` an optional
        // field left behind — Postgres rejects `undefined` inside jsonb.
        toolCalls:
          turn.toolCalls === undefined || turn.toolCalls.length === 0
            ? null
            : toJsonArray(turn.toolCalls),
        confidence: turn.confidence ?? null,
        language: turn.language ?? null,
      })
      .onConflictDoNothing({
        target: [schema.transcriptTurn.callId, schema.transcriptTurn.sequence],
      });
  } catch (cause) {
    // Swallowed on purpose. See the note above: the alternative is dropping a live call
    // because one insert failed.
    log.error("A transcript turn could not be written.", {
      callId: turn.callId,
      sequence: turn.sequence,
      // The text is not logged: it is the caller's own words, and a log is not the place
      // for conversation content.
      reason: cause instanceof Error ? cause.name : "unknown",
    });
  }
}

/**
 * Serialises tool invocations for the jsonb column.
 *
 * Through `JSON.parse(JSON.stringify(...))` rather than a cast, because that is what
 * actually removes the `undefined` values an absent `result` or `errorMessage` leaves in
 * the object. Postgres rejects `undefined` inside jsonb, so a cast would typecheck and
 * then fail at runtime on exactly the tool calls that failed.
 */
function toJsonArray(invocations: readonly ToolInvocation[]): JsonValue[] {
  // SAFETY: `ToolInvocation` is validated by `toolInvocationSchema`, whose every field is
  // a JSON value, so the round-trip produces a `JsonValue[]` by construction. Re-parsing
  // with `jsonValueSchema` here would walk every tool result on every turn to prove what
  // the source schema already established.
  return JSON.parse(JSON.stringify(invocations)) as JsonValue[];
}

/** The columns a status transition writes. */
type TransitionColumns = {
  status?: SQL<CallStatus>;
  startedAt?: SQL<Date | null>;
  endedAt?: SQL<Date | null>;
};

/** `status IN (<from>)` for an event, or null when the event changes no status. */
function canTransition(event: CallEvent): SQL | null {
  const transition = transitionFor(event);
  return transition === null ? null : inArray(schema.call.status, [...transition.from]);
}

/**
 * The `set` columns a transition writes, each guarded by `CASE WHEN status IN (<from>)`
 * so the row's status at write time decides, not a value read earlier. Empty when the
 * event changes no status.
 *
 * Guarded in `SET` rather than only in `WHERE` so a statement can still write its other
 * columns when the status stays. It is still safe under concurrency: under Postgres READ
 * COMMITTED, an `UPDATE` that waited on a row lock re-evaluates both its `WHERE` and its
 * `SET` expressions against the row the other transaction committed, so a concurrent writer
 * cannot slip past a terminal status.
 *
 * `now` is app time, as every other timestamp the engine writes is.
 */
function transitionColumns(event: CallEvent, now: Date): TransitionColumns {
  const transition = transitionFor(event);
  if (transition === null) return {};
  const guard = inArray(schema.call.status, [...transition.from]);
  const at = sql.param(now, schema.call.startedAt);

  const columns: TransitionColumns = {
    status: sql<CallStatus>`case when ${guard} then ${transition.to} else ${schema.call.status} end`,
  };
  if (transition.to === "in_progress") {
    columns.startedAt = sql<Date | null>`case when ${guard} then coalesce(${schema.call.startedAt}, ${at}) else ${schema.call.startedAt} end`;
  }
  if (isTerminalStatus(transition.to)) {
    columns.endedAt = sql<Date | null>`case when ${guard} then coalesce(${schema.call.endedAt}, ${at}) else ${schema.call.endedAt} end`;
  }
  return columns;
}

/** What the engine knows about a call it is running. */
export type CallRow = {
  readonly id: string;
  readonly workspaceId: string;
  readonly agentId: string;
  readonly agentVersion: number;
  readonly status: CallStatus;
  readonly direction: "inbound" | "outbound" | "web";
  readonly telephonyProvider: string;
  readonly providerCallId: string | null;
  readonly fromNumber: string | null;
  readonly toNumber: string | null;
  readonly variables: Readonly<Record<string, string>>;
  readonly startedAt: Date | null;
  /** The campaign that placed it, whose brief the agent is given. Null for any other call. */
  readonly batchId: string | null;
};

const variablesSchema = z.record(z.string(), z.string());

/** Loads a call by id, scoped to nothing — the media socket has only the id. */
export async function loadCall(callId: string): Promise<Result<CallRow>> {
  const db = getDb();

  const rows = await db
    .select({
      id: schema.call.id,
      workspaceId: schema.call.workspaceId,
      agentId: schema.call.agentId,
      agentVersion: schema.call.agentVersion,
      status: schema.call.status,
      direction: schema.call.direction,
      telephonyProvider: schema.call.telephonyProvider,
      providerCallId: schema.call.providerCallId,
      fromNumber: schema.call.fromNumber,
      toNumber: schema.call.toNumber,
      variables: schema.call.variables,
      startedAt: schema.call.startedAt,
      batchId: schema.call.batchId,
    })
    .from(schema.call)
    .where(eq(schema.call.id, callId))
    .limit(1);

  const row = rows[0];
  if (row === undefined) {
    return err(
      appError("not_found", "This call does not exist.", {
        details: { callId },
        retryable: false,
      }),
    );
  }

  const variables = variablesSchema.safeParse(row.variables);

  return ok({
    ...row,
    // A malformed variables blob becomes empty rather than failing the call. The prompt
    // then renders `{name}` unfilled, which is a worse greeting but still a working call.
    variables: variables.success ? variables.data : {},
  });
}

/**
 * Finds which agent answers calls to one of our numbers.
 *
 * The inbound webhook's hot path: a call has arrived and the caller is listening to
 * silence until this returns, which is why `phone_number_inbound_idx` exists on
 * (e164, inbound_agent_id).
 *
 * Note the deliberate absence of a workspace predicate. There is none available — the
 * carrier tells us a dialled number and nothing else — and that is safe here precisely
 * because `phone_number_e164_active_key` makes the number unique among active rows: the
 * number *is* the tenant identifier, and the workspace it resolves to is then used to
 * scope everything after. Removed rows are filtered in the query, because the same
 * number can have several of them, one per workspace it was once in.
 */
export async function findInboundAgent(
  dialledNumber: string,
): Promise<Result<{ readonly workspaceId: string; readonly agentId: string }>> {
  const db = getDb();

  const rows = await db
    .select({
      workspaceId: schema.phoneNumber.workspaceId,
      inboundAgentId: schema.phoneNumber.inboundAgentId,
    })
    .from(schema.phoneNumber)
    .where(and(eq(schema.phoneNumber.e164, dialledNumber), isNull(schema.phoneNumber.releasedAt)))
    .limit(1);

  const row = rows[0];
  if (row === undefined) {
    return err(
      appError(
        "not_found",
        "No agent is configured for the number that was dialled.",
        // The dialled number is one of *our* numbers, not the caller's, so it is not
        // personal data and naming it is what makes this diagnosable.
        { details: { dialledNumber }, retryable: false },
      ),
    );
  }

  if (row.inboundAgentId === null) {
    return err(
      appError("invalid_state", "This number has no agent bound to it.", {
        details: { dialledNumber },
        retryable: false,
      }),
    );
  }

  return ok({ workspaceId: row.workspaceId, agentId: row.inboundAgentId });
}

/**
 * Finds which workspace a carrier's call id belongs to.
 *
 * Needed before a status webhook's signature can be verified: the auth token to verify
 * against is the workspace's, and the workspace is not known until the call is found. Scoped
 * by provider as well as id, because two carriers can mint the same id string and matching on
 * the id alone would let one carrier's webhook resolve to another's call.
 */
export async function findCallWorkspace(params: {
  readonly providerCallId: string;
  readonly telephonyProvider: string;
}): Promise<Result<{ readonly callId: string; readonly workspaceId: string }>> {
  const db = getDb();

  const rows = await db
    .select({ id: schema.call.id, workspaceId: schema.call.workspaceId })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.providerCallId, params.providerCallId),
        eq(schema.call.telephonyProvider, params.telephonyProvider),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (row === undefined) {
    return err(
      appError("not_found", "No call matches this provider call id.", {
        details: { provider: params.telephonyProvider },
        retryable: false,
      }),
    );
  }

  return ok({ callId: row.id, workspaceId: row.workspaceId });
}

/** Creates the call row for an inbound call, which has no prior record. */
export async function createInboundCall(params: {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly agentVersion: number;
  readonly telephonyProvider: string;
  readonly providerCallId: string;
  readonly fromNumber: string;
  readonly toNumber: string;
}): Promise<Result<{ readonly callId: string }>> {
  const db = getDb();

  const rows = await db
    .insert(schema.call)
    .values({
      workspaceId: params.workspaceId,
      agentId: params.agentId,
      agentVersion: params.agentVersion,
      direction: "inbound",
      // `in_progress` immediately: for an inbound call the carrier has already connected
      // the caller, so there is no ringing state to report and audio is about to flow.
      status: initialStatus("inbound"),
      telephonyProvider: params.telephonyProvider,
      providerCallId: params.providerCallId,
      fromNumber: params.fromNumber,
      toNumber: params.toNumber,
      startedAt: new Date(),
    })
    .returning({ id: schema.call.id });

  const row = rows[0];
  if (row === undefined) {
    return err(appError("internal", "The call record was not created.", { retryable: true }));
  }
  return ok({ callId: row.id });
}

/**
 * The number an outbound call goes out from when the request names none.
 *
 * One of the workspace's active numbers on the agent's own carrier, preferring the one that
 * answers for this agent, so a person called back by the agent sees the number they would
 * ring to reach it. Then the oldest, so the choice is stable from call to call. Null when
 * the workspace has no number on that carrier, which the caller reports rather than
 * guessing at another carrier's number.
 */
export async function findDefaultFromNumber(params: {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly provider: string;
}): Promise<string | null> {
  const rows = await getDb()
    .select({ e164: schema.phoneNumber.e164 })
    .from(schema.phoneNumber)
    .where(
      and(
        eq(schema.phoneNumber.workspaceId, params.workspaceId),
        eq(schema.phoneNumber.provider, params.provider),
        eq(schema.phoneNumber.voiceEnabled, true),
        isNull(schema.phoneNumber.releasedAt),
      ),
    )
    .orderBy(
      sql`${schema.phoneNumber.inboundAgentId} is not distinct from ${params.agentId} desc`,
      schema.phoneNumber.acquiredAt,
    )
    .limit(1);
  return rows[0]?.e164 ?? null;
}

/** Creates the queued row for an outbound call, before the carrier is asked to dial. */
export async function createOutboundCall(params: {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly agentVersion: number;
  readonly telephonyProvider: string;
  readonly fromNumber: string;
  readonly toNumber: string;
  readonly variables: Readonly<Record<string, string>>;
  readonly idempotencyKey?: string;
  readonly batchId?: string;
}): Promise<Result<{ readonly callId: string; readonly reused: boolean }>> {
  const db = getDb();

  // The idempotency path exists because "a retried request with the same key returns the
  // original call rather than dialling the recipient twice, which is the kind of bug that
  // gets an account reported."
  if (params.idempotencyKey !== undefined) {
    const existing = await db
      .select({ id: schema.call.id })
      .from(schema.call)
      .where(
        and(
          eq(schema.call.workspaceId, params.workspaceId),
          eq(schema.call.idempotencyKey, params.idempotencyKey),
        ),
      )
      .limit(1);

    const row = existing[0];
    if (row !== undefined) return ok({ callId: row.id, reused: true });
  }

  const rows = await db
    .insert(schema.call)
    .values({
      workspaceId: params.workspaceId,
      agentId: params.agentId,
      agentVersion: params.agentVersion,
      direction: "outbound",
      // Queued rather than initiated: "queued means our worker has it, initiated means
      // the carrier accepted it", and the carrier has not been asked yet.
      status: initialStatus("outbound"),
      telephonyProvider: params.telephonyProvider,
      fromNumber: params.fromNumber,
      toNumber: params.toNumber,
      variables: { ...params.variables },
      idempotencyKey: params.idempotencyKey ?? null,
      batchId: params.batchId ?? null,
    })
    .returning({ id: schema.call.id });

  const row = rows[0];
  if (row === undefined) {
    return err(appError("internal", "The call record was not created.", { retryable: true }));
  }
  return ok({ callId: row.id, reused: false });
}

/**
 * Creates the queued row for a browser test call, unless the workspace has too many running.
 *
 * The count and the insert share one transaction behind a per-workspace advisory lock.
 * Without the lock, two tabs pressing "Talk to agent" together both count one running call,
 * both pass a limit of two, and both insert.
 *
 * A web call still `queued` past `staleBefore` is a browser that was handed a media URL and
 * never connected, and that URL has expired. Those are cancelled here, before counting, so an
 * abandoned attempt does not hold a slot. Re-running this converges: a row already cancelled
 * no longer matches. Only the last hour is counted, so a row stranded `in_progress` by a
 * crashed engine frees its slot without needing a reaper.
 */
export async function createWebCall(params: {
  readonly workspaceId: string;
  readonly agentId: string;
  readonly agentVersion: number;
  readonly limit: number;
  readonly staleBefore: Date;
}): Promise<Result<{ readonly callId: string }>> {
  const db = getDb();
  const countedSince = new Date(Date.now() - 60 * 60 * 1000);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${params.workspaceId}))`);

    const ofThisWorkspace = and(
      eq(schema.call.workspaceId, params.workspaceId),
      eq(schema.call.direction, "web"),
    );

    const abandoned: CallEvent = { kind: "web_abandoned" };
    const isAbandonable = canTransition(abandoned);
    if (isAbandonable === null) throw new Error("web_abandoned must have a transition");

    await tx
      .update(schema.call)
      .set({
        ...transitionColumns(abandoned, new Date()),
        errorMessage: "The browser never connected to this test call.",
      })
      .where(and(ofThisWorkspace, isAbandonable, lt(schema.call.createdAt, params.staleBefore)));

    const [running] = await tx
      .select({ count: count() })
      .from(schema.call)
      .where(
        and(
          ofThisWorkspace,
          inArray(schema.call.status, ["queued", "in_progress"]),
          gt(schema.call.createdAt, countedSince),
        ),
      );

    const active = running?.count ?? 0;
    if (active >= params.limit) {
      return err(
        appError(
          "rate_limited",
          `${active === 1 ? "A test call is" : `${active} test calls are`} already running in this workspace. End one before starting another.`,
          { details: { activeWebCalls: active, limit: params.limit }, retryable: true },
        ),
      );
    }

    const rows = await tx
      .insert(schema.call)
      .values({
        workspaceId: params.workspaceId,
        agentId: params.agentId,
        agentVersion: params.agentVersion,
        direction: "web",
        status: initialStatus("web"),
        telephonyProvider: "web",
        fromNumber: null,
        toNumber: null,
        variables: {},
      })
      .returning({ id: schema.call.id });

    const row = rows[0];
    if (row === undefined) {
      return err(appError("internal", "The call record was not created.", { retryable: true }));
    }
    return ok({ callId: row.id });
  });
}

/**
 * Records that a call's media stream connected, and returns the call's status afterwards.
 * A browser call starts here; a carrier call's status is the carrier's to report.
 *
 * A browser call moves only from `queued`, so it can only ever start once, and one cancelled
 * while the browser was still connecting stays cancelled. The caller learns that from the
 * returned status rather than running a conversation on a finished call.
 */
export async function recordMediaConnected(params: {
  readonly callId: string;
  readonly workspaceId: string;
  readonly direction: CallDirection;
  /** The status the caller loaded, returned unchanged when the event changes nothing. */
  readonly status: CallStatus;
}): Promise<Result<{ readonly status: CallStatus }>> {
  const event: CallEvent = { kind: "media_connected", direction: params.direction };
  const isConnectable = canTransition(event);
  if (isConnectable === null) return ok({ status: params.status });

  const db = getDb();
  const ofThisCall = and(
    eq(schema.call.id, params.callId),
    eq(schema.call.workspaceId, params.workspaceId),
  );

  const moved = await db
    .update(schema.call)
    .set(transitionColumns(event, new Date()))
    .where(and(ofThisCall, isConnectable))
    .returning({ status: schema.call.status });
  const movedRow = moved[0];
  if (movedRow !== undefined) return ok({ status: movedRow.status });

  // Not in a status this event leaves: already started, or moved underneath us, most often
  // a browser call swept as abandoned. Its status now is the answer.
  const current = await db
    .select({ status: schema.call.status })
    .from(schema.call)
    .where(ofThisCall)
    .limit(1);
  const currentRow = current[0];
  if (currentRow !== undefined) return ok({ status: currentRow.status });

  return err(
    appError("not_found", "This call does not exist.", {
      details: { callId: params.callId },
      retryable: false,
    }),
  );
}

/**
 * Records the carrier's own call id, once it has accepted the call.
 *
 * The id is stored whatever the status, because status webhooks match on it. The status
 * moves to `initiated` only from `queued`: a call already further along, or already
 * finished, keeps the status it has.
 */
export async function attachProviderCallId(params: {
  readonly callId: string;
  readonly workspaceId: string;
  readonly providerCallId: string;
}): Promise<void> {
  const db = getDb();
  await db
    .update(schema.call)
    .set({
      providerCallId: params.providerCallId,
      ...transitionColumns({ kind: "carrier_accepted" }, new Date()),
    })
    .where(and(eq(schema.call.id, params.callId), eq(schema.call.workspaceId, params.workspaceId)));
}

/**
 * Records the live call id the media stream's `start` frame named.
 *
 * Usually the id we already hold. It differs for a Plivo outbound call, where dialling
 * returns a request id and the call id exists only once the callee answers. Until it is
 * stored, that call's status and recording webhooks match no row.
 */
export async function recordLiveProviderCallId(params: {
  readonly callId: string;
  readonly workspaceId: string;
  readonly providerCallId: string;
}): Promise<void> {
  const db = getDb();
  await db
    .update(schema.call)
    .set({ providerCallId: params.providerCallId })
    .where(and(eq(schema.call.id, params.callId), eq(schema.call.workspaceId, params.workspaceId)));
}

/**
 * Stores the carrier's recording URL from a recording webhook.
 *
 * The worker's reconciler picks up any ended call with a recording URL and no stored copy,
 * so writing the URL is all it takes to get the audio fetched. Scoped like a status
 * change: by carrier, carrier id, and the workspace whose secret verified the webhook.
 */
export async function attachRecording(params: {
  readonly workspaceId: string;
  readonly providerCallId: string;
  readonly telephonyProvider: string;
  readonly recordingUrl: string;
}): Promise<Result<{ readonly callId: string }>> {
  const db = getDb();
  const rows = await db
    .update(schema.call)
    .set({ recordingUrl: params.recordingUrl })
    .where(
      and(
        eq(schema.call.providerCallId, params.providerCallId),
        eq(schema.call.telephonyProvider, params.telephonyProvider),
        eq(schema.call.workspaceId, params.workspaceId),
      ),
    )
    .returning({ id: schema.call.id });

  const row = rows[0];
  if (row === undefined) {
    return err(
      appError("not_found", "No call matches this provider call id.", {
        details: { provider: params.telephonyProvider },
        retryable: false,
      }),
    );
  }
  return ok({ callId: row.id });
}

/**
 * Applies a carrier status change.
 *
 * The carrier's adapter normalises its own status words to a `CallStatus`; the record
 * decides, through `call-transitions.ts`, whether the call may move there.
 *
 * A terminal status is never overwritten, which is the load-bearing rule. Carriers send
 * `completed` after `no-answer` on the same call, and letting the later one win would
 * turn every unanswered call into a successful one in the dashboard.
 */
export async function applyProviderStatus(params: {
  /**
   * The workspace whose credentials verified the webhook. The call must belong to it: a
   * webhook signed by one tenant must never update another tenant's call.
   */
  readonly workspaceId: string;
  readonly providerCallId: string;
  readonly telephonyProvider: string;
  /** Already mapped by the carrier's adapter; null changes nothing. */
  readonly status: CallStatus | null;
  readonly durationSec?: number;
  readonly recordingUrl?: string;
}): Promise<Result<{ readonly callId: string; readonly status: CallStatus }>> {
  const db = getDb();
  const notFound = () =>
    err(
      appError("not_found", "No call matches this provider call id.", {
        details: { provider: params.telephonyProvider },
        retryable: false,
      }),
    );

  if (params.status === null) {
    // An unrecognised status is not an error: carriers add them, and the ones we do not
    // map are progress updates that change nothing about how the call is handled.
    const rows = await db
      .select({ id: schema.call.id, status: schema.call.status })
      .from(schema.call)
      .where(matchesCarrierCall(params))
      .limit(1);
    const row = rows[0];
    return row === undefined ? notFound() : ok({ callId: row.id, status: row.status });
  }

  // One statement, so the status the row has when it is written decides. A terminal call
  // keeps its status — a later `completed` after a `no_answer` must not promote the call to
  // answered — but the duration and recording are still worth taking, since they arrive on
  // the final webhook. Assigned one field at a time rather than spread conditionally: each
  // is genuinely absent on most webhooks — a `ringing` carries no duration — and an explicit
  // `undefined` in a Drizzle `set` writes SQL NULL, which would erase a duration a previous
  // webhook already recorded.
  const updates: TransitionColumns & { durationSec?: number; recordingUrl?: string } =
    transitionColumns({ kind: "carrier_reported", status: params.status }, new Date());
  if (params.durationSec !== undefined) updates.durationSec = params.durationSec;
  if (params.recordingUrl !== undefined) updates.recordingUrl = params.recordingUrl;

  const rows = await db
    .update(schema.call)
    .set(updates)
    .where(matchesCarrierCall(params))
    .returning({ id: schema.call.id, status: schema.call.status });

  const row = rows[0];
  return row === undefined ? notFound() : ok({ callId: row.id, status: row.status });
}

/**
 * The call a carrier webhook names, scoped by provider as well as id: two carriers can mint
 * the same id string, and matching on the id alone would let one carrier's webhook update
 * another's call. And by workspace, for the same reason across tenants.
 */
function matchesCarrierCall(params: {
  readonly workspaceId: string;
  readonly providerCallId: string;
  readonly telephonyProvider: string;
}): SQL | undefined {
  return and(
    eq(schema.call.providerCallId, params.providerCallId),
    eq(schema.call.telephonyProvider, params.telephonyProvider),
    eq(schema.call.workspaceId, params.workspaceId),
  );
}

/**
 * Writes the final state of a call: how it ended and how it went.
 *
 * One statement rather than several. This runs during shutdown as well as on an ordinary
 * hangup, and a multi-statement finalise can be interrupted between writes, leaving a
 * call marked `completed` with half its quality metrics missing.
 *
 * Every metric is written, but the status only on a call not already finished, and an
 * existing `endedAt` is kept: a carrier's `no_answer` or `completed` that arrived first
 * stands.
 */
export async function finaliseCall(params: {
  readonly callId: string;
  readonly workspaceId: string;
  readonly status: CallStatus;
  readonly hangupReason: HangupReason;
  readonly durationSec: number;
  readonly turnCount: number;
  readonly userInterruptedAgent: number;
  readonly agentInterruptedUser: number;
  readonly medianResponseMs: number;
  readonly p95ResponseMs: number;
  readonly talkToListenRatio: number;
  readonly answeredByVoicemail: boolean;
  /** What the call used, by provider, which the dashboard prices. */
  readonly usage?: CallUsage;
  readonly transferredTo?: string;
  readonly errorMessage?: string;
}): Promise<void> {
  const db = getDb();

  try {
    const finalised = await db
      .update(schema.call)
      .set({
        ...transitionColumns({ kind: "session_ended", status: params.status }, new Date()),
        hangupReason: params.hangupReason,
        durationSec: Math.max(0, Math.round(params.durationSec)),
        turnCount: params.turnCount,
        userInterruptedAgent: params.userInterruptedAgent,
        agentInterruptedUser: params.agentInterruptedUser,
        medianResponseMs: params.medianResponseMs,
        p95ResponseMs: params.p95ResponseMs,
        talkToListenRatio: params.talkToListenRatio,
        answeredByVoicemail: params.answeredByVoicemail,
        usage: params.usage ?? null,
        transferredTo: params.transferredTo ?? null,
        errorMessage: params.errorMessage ?? null,
      })
      .where(
        and(eq(schema.call.id, params.callId), eq(schema.call.workspaceId, params.workspaceId)),
      )
      .returning({ batchId: schema.call.batchId });

    // A campaign call is read back against its brief as soon as it ends, so its results
    // show within a minute rather than at the scheduler's next pass. The scheduler still
    // enqueues any this misses, under the same key.
    if (finalised[0]?.batchId !== null && finalised[0]?.batchId !== undefined) {
      await enqueueJob(
        db,
        {
          kind: "call.analyze",
          payload: { workspaceId: params.workspaceId, callId: params.callId },
        },
        { idempotencyKey: callAnalyzeKey(params.callId) },
      );
    }
  } catch (cause) {
    // Logged rather than rethrown: this is the last thing that happens on a call, and
    // throwing here would take down a worker that has nothing left to do for it. The
    // consequence is a call stuck in `in_progress`, which a reaper can find later —
    // strictly better than an unhandled rejection during shutdown.
    logError(
      "A call could not be finalised.",
      appError("internal", "The final call record was not written.", {
        details: { callId: params.callId },
        retryable: true,
        cause,
      }),
    );
  }
}

/** Marks a call failed before it ever connected. A call already finished is left alone. */
export async function failCall(params: {
  readonly callId: string;
  readonly workspaceId: string;
  readonly message: string;
}): Promise<void> {
  const db = getDb();
  const failed: CallEvent = { kind: "failed_before_session" };
  const isFailable = canTransition(failed);
  if (isFailable === null) throw new Error("failed_before_session must have a transition");

  await db
    .update(schema.call)
    .set({
      ...transitionColumns(failed, new Date()),
      hangupReason: "provider_failure",
      // Written for a user rather than a log, per the column's own comment. Truncated to
      // the schema's ceiling.
      errorMessage: params.message.slice(0, 2000),
    })
    .where(
      and(
        eq(schema.call.id, params.callId),
        eq(schema.call.workspaceId, params.workspaceId),
        isFailable,
      ),
    );
}
