import type { CallStatus, HangupReason, ProviderKind } from "@voxai/core";
import { providerKinds } from "@voxai/core";
import { callStatusLabel, hangupLabel } from "./call-display";

/**
 * The arithmetic and judgement behind the Overview page, with no database in it.
 *
 * `queries/overview.ts` fetches rows; everything that decides what those rows mean
 * lives here, so each rule can be tested with plain objects. That split matters most
 * for the three things a reader would otherwise have to take on trust: how an hourly
 * bucket becomes a headline figure, when a change is worth a chip, and what counts as
 * something needing attention.
 */

// ---------------------------------------------------------------------- statuses

/**
 * Statuses that are not an attempt yet, or never became one.
 *
 * A scheduled or queued call has not touched the carrier, and a canceled one never
 * will. Counting them would make a campaign that queued a thousand calls look like a
 * thousand calls placed in the last hour.
 */
export const NOT_ATTEMPTED_STATUSES = [
  "scheduled",
  "queued",
  "canceled",
] as const satisfies readonly CallStatus[];

/**
 * Statuses that have a final outcome, for the denominator of the answer rate.
 *
 * A call still ringing has not been answered *yet*, and leaving it in the
 * denominator makes the rate dip every time someone looks during a busy minute.
 */
export const SETTLED_STATUSES = [
  "completed",
  "no_answer",
  "busy",
  "rejected",
  "disconnected",
  "failed",
] as const satisfies readonly CallStatus[];

/** Matches `ANSWERED_STATUSES` in `queries/calls.ts` and the analytics rollup. */
export const ANSWERED_STATUS = "completed" as const satisfies CallStatus;

/** Statuses that count as a call going wrong, for the failures list. */
export const FAILED_STATUSES = ["failed", "disconnected"] as const satisfies readonly CallStatus[];

/**
 * How old an unfinished call may be and still count as live.
 *
 * A call row can be stranded in `ringing` or `in_progress` if the engine dies mid-call.
 * Without a ceiling it would sit on the Overview as a live call for ever, with a timer
 * counting up past a day. Six hours is far beyond any call the engine allows.
 */
export const LIVE_CALL_MAX_AGE_HOURS = 6;

/**
 * The oldest `created_at` a call can have and still be live at `now`. The live panel,
 * the sidebar's count and `effectiveCallStatus` all read this, so they cannot disagree
 * about whether a call is happening.
 */
export function liveCallCutoff(now: Date): Date {
  return new Date(now.getTime() - LIVE_CALL_MAX_AGE_HOURS * 60 * 60 * 1000);
}

/**
 * The status to show for a call: its own, except that a call stranded in `ringing` or
 * `in_progress` past the live ceiling is shown as ended.
 *
 * Its row never got an ending, so none of the finished statuses is known. A call that
 * had connected is shown as `disconnected` ("Dropped"), since its conversation stopped
 * without a recorded end; one that never connected rang out, so `no_answer`. Showing
 * either as "Live" would put a teal dot on a call from months ago.
 */
export function effectiveCallStatus(status: CallStatus, createdAt: Date, now: Date): CallStatus {
  if (status !== "ringing" && status !== "in_progress") return status;
  if (createdAt.getTime() >= liveCallCutoff(now).getTime()) return status;
  return status === "in_progress" ? "disconnected" : "no_answer";
}

// ------------------------------------------------------------------------ stats

/** The window the headline figures cover. */
export const WINDOW_HOURS = 24;

/** One hour of calls, `hoursAgo` counted back from now: 0 is the latest hour. */
export type HourBucket = {
  readonly hoursAgo: number;
  /** Calls that were attempted, whatever happened to them. */
  readonly calls: number;
  /** Calls with a final outcome. */
  readonly settled: number;
  readonly answered: number;
  /** Seconds of talk time across the answered calls. */
  readonly answeredDurationSec: number;
  /** Median of the per-call median response times, in ms, or null with no data. */
  readonly p50ResponseMs: number | null;
};

/** The p50 over a whole window, which cannot be derived from hourly medians. */
export type WindowLatency = {
  readonly current: number | null;
  readonly previous: number | null;
};

export type StatMetric = {
  /** The last 24 hours, or null when there is nothing to take a figure from. */
  readonly value: number | null;
  /** The 24 hours before that. */
  readonly previous: number | null;
  /** Hourly points, oldest first. Hours with no data are left out, not zeroed. */
  readonly series: readonly number[];
};

export type OverviewStats = {
  readonly calls: StatMetric;
  readonly answerRate: StatMetric;
  readonly averageDurationSec: StatMetric;
  /** Seconds of conversation across answered calls, the sum behind the average. */
  readonly talkTimeSec: StatMetric;
  readonly p50LatencyMs: StatMetric;
};

type Totals = { calls: number; settled: number; answered: number; durationSec: number };

function emptyTotals(): Totals {
  return { calls: 0, settled: 0, answered: 0, durationSec: 0 };
}

function rateOf(totals: Pick<Totals, "settled" | "answered">): number | null {
  return totals.settled === 0 ? null : totals.answered / totals.settled;
}

/**
 * Mean talk time over answered calls only. Calls that rang out at zero seconds would
 * drag it toward nothing and describe no conversation that happened.
 */
function averageDurationOf(totals: Pick<Totals, "answered" | "durationSec">): number | null {
  return totals.answered === 0 ? null : Math.round(totals.durationSec / totals.answered);
}

/**
 * Hourly buckets, as the four headline figures with their previous-day comparison and
 * a 24-point trend each.
 *
 * Calls are counted from the hourly rows, which add up exactly. Latency is the
 * exception: a median of medians is not a median, so the window figure comes in
 * separately from its own percentile query and the buckets only draw the trend.
 *
 * Trend points for rates, durations and latency skip hours with no data rather than
 * plotting them as zero or carrying the last value forward. A quiet 3am is not a 0%
 * answer rate, and a sparkline is only claiming a shape.
 */
export function summariseHourlyCalls(
  buckets: readonly HourBucket[],
  latency: WindowLatency,
): OverviewStats {
  const current = emptyTotals();
  const previous = emptyTotals();
  const byHour = new Map<number, HourBucket>();

  for (const bucket of buckets) {
    if (bucket.hoursAgo < 0 || bucket.hoursAgo >= WINDOW_HOURS * 2) continue;
    byHour.set(bucket.hoursAgo, bucket);
    const into = bucket.hoursAgo < WINDOW_HOURS ? current : previous;
    into.calls += bucket.calls;
    into.settled += bucket.settled;
    into.answered += bucket.answered;
    into.durationSec += bucket.answeredDurationSec;
  }

  const callSeries: number[] = [];
  const rateSeries: number[] = [];
  const durationSeries: number[] = [];
  const talkTimeSeries: number[] = [];
  const latencySeries: number[] = [];

  for (let hoursAgo = WINDOW_HOURS - 1; hoursAgo >= 0; hoursAgo -= 1) {
    const bucket = byHour.get(hoursAgo);
    callSeries.push(bucket?.calls ?? 0);
    // Zero-filled like the call count: talk time is a sum, and an hour with nobody on
    // the phone is a true zero rather than a missing reading.
    talkTimeSeries.push(bucket?.answeredDurationSec ?? 0);
    if (bucket === undefined) continue;
    const rate = rateOf({ settled: bucket.settled, answered: bucket.answered });
    if (rate !== null) rateSeries.push(rate);
    const duration = averageDurationOf({
      answered: bucket.answered,
      durationSec: bucket.answeredDurationSec,
    });
    if (duration !== null) durationSeries.push(duration);
    if (bucket.p50ResponseMs !== null) latencySeries.push(bucket.p50ResponseMs);
  }

  return {
    calls: {
      // Zero is a true count. A workspace with no calls has made zero of them; it is
      // the rates that have nothing to divide.
      value: current.calls,
      previous: previous.calls,
      series: callSeries,
    },
    answerRate: { value: rateOf(current), previous: rateOf(previous), series: rateSeries },
    averageDurationSec: {
      value: averageDurationOf(current),
      previous: averageDurationOf(previous),
      series: durationSeries,
    },
    talkTimeSec: {
      // Null with no answered call, so the tile shows a dash beside its "no answered
      // calls yet" line rather than a "0 min" that reads as a measurement.
      value: current.answered === 0 ? null : current.durationSec,
      previous: previous.answered === 0 ? null : previous.durationSec,
      series: talkTimeSeries,
    },
    p50LatencyMs: {
      value: latency.current,
      previous: latency.previous,
      series: latencySeries,
    },
  };
}

// ------------------------------------------------------------------------ deltas

/**
 * What kind of figure a change is measured on, since that decides both the unit and
 * which direction is good news.
 *
 * - `volume`: relative change, and neither direction is good. More calls is not
 *   better in itself.
 * - `rate`: percentage points. Higher is better.
 * - `duration`: relative change, neutral. A longer call is a better conversation or a
 *   worse one depending on the agent.
 * - `latency`: relative change. Lower is better.
 */
export type DeltaKind = "volume" | "rate" | "duration" | "latency";

export type Delta = {
  readonly direction: "up" | "down" | "flat";
  readonly label: string;
  readonly sentiment: "good" | "bad" | "neutral";
};

/**
 * Relative changes past this read as a bug rather than movement: "+4300%" off a
 * baseline of two calls says nothing a reader can use.
 */
const MAX_PERCENT = 999;

function signed(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

function directionOf(change: number): Delta["direction"] {
  if (change > 0) return "up";
  if (change < 0) return "down";
  return "flat";
}

/**
 * The chip beside a figure, or null when there is honestly nothing to compare.
 *
 * Null rather than a made-up change when either side is missing: a first day has no
 * previous day, and "+100%" for it is a number someone will screenshot.
 */
export function computeDelta(
  kind: DeltaKind,
  current: number | null,
  previous: number | null,
): Delta | null {
  if (current === null || previous === null) return null;

  if (kind === "rate") {
    const points = Math.round((current - previous) * 100);
    return {
      direction: directionOf(points),
      label: `${signed(points)} pts`,
      sentiment: points === 0 ? "neutral" : points > 0 ? "good" : "bad",
    };
  }

  if (previous === 0) {
    // Only a count can sensibly go from nothing to something.
    return kind === "volume" && current > 0
      ? { direction: "up", label: "New", sentiment: "neutral" }
      : null;
  }

  const percent = Math.round(((current - previous) / previous) * 100);
  const direction = directionOf(percent);
  const capped = Math.min(Math.abs(percent), MAX_PERCENT);
  const overflow = Math.abs(percent) > MAX_PERCENT ? ">" : "";
  const label = `${overflow}${signed(percent < 0 ? -capped : capped)}%`;

  if (kind === "latency") {
    return {
      direction,
      label,
      sentiment: direction === "flat" ? "neutral" : direction === "down" ? "good" : "bad",
    };
  }
  return { direction, label, sentiment: "neutral" };
}

// ---------------------------------------------------------------------- failures

export type FailedCallRow = {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly status: CallStatus;
  readonly hangupReason: HangupReason | null;
  readonly errorMessage: string | null;
  readonly createdAt: Date;
};

export type FailureGroup = {
  readonly agentId: string;
  readonly agentName: string;
  readonly count: number;
  /** The most recent call in the group, where the fix starts: its error is on that page. */
  readonly latestCallId: string;
  readonly latestAt: Date;
  /** Why they failed, in words. */
  readonly reason: string;
};

/** The words for why a call failed: the carrier's message first, then the hangup. */
function failureReason(row: FailedCallRow): string {
  const message = row.errorMessage?.trim();
  if (message !== undefined && message !== "") return message;
  if (row.hangupReason !== null) return hangupLabel(row.hangupReason);
  return callStatusLabel(row.status);
}

/**
 * Failed calls folded into one entry per agent and cause.
 *
 * Forty calls dying with the same expired key are one problem, and forty rows would
 * bury the numbers misconfiguration beneath them. `rows` must be newest first, so the
 * first row seen for a group is its latest call.
 */
export function groupFailures(rows: readonly FailedCallRow[]): readonly FailureGroup[] {
  const groups = new Map<string, FailureGroup>();

  for (const row of rows) {
    const reason = failureReason(row);
    const key = `${row.agentId}\u0000${reason}`;
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, {
        agentId: row.agentId,
        agentName: row.agentName,
        count: 1,
        latestCallId: row.id,
        latestAt: row.createdAt,
        reason,
      });
    } else {
      groups.set(key, { ...existing, count: existing.count + 1 });
    }
  }

  return [...groups.values()].toSorted(
    (a, b) => b.count - a.count || b.latestAt.getTime() - a.latestAt.getTime(),
  );
}

// ----------------------------------------------------------------------- numbers

export type NumberRow = {
  readonly id: string;
  readonly e164: string;
  readonly provider: string;
  readonly voiceEnabled: boolean;
  readonly inboundAgentId: string | null;
  readonly agentName: string | null;
  /** Null while the agent is a draft that has never been saved. */
  readonly agentCurrentVersion: number | null;
  readonly agentArchived: boolean;
};

export type NumberProblemKind = "carrier_not_connected" | "no_agent" | "agent_not_live";

export type NumberProblem = {
  readonly numberId: string;
  readonly e164: string;
  readonly kind: NumberProblemKind;
  readonly detail: string;
};

/**
 * Numbers that would ring and not reach a working agent.
 *
 * One problem per number, the first that applies, ordered by what must be fixed
 * first: without a carrier connection nothing else about the number matters.
 * Voice-disabled numbers are skipped because they were never meant to answer.
 *
 * @param connectedProviders provider ids with a credential saved in this workspace
 */
export function findNumberProblems(
  numbers: readonly NumberRow[],
  connectedProviders: ReadonlySet<string>,
  carrierName: (providerId: string) => string,
): readonly NumberProblem[] {
  const problems: NumberProblem[] = [];

  for (const number of numbers) {
    if (!number.voiceEnabled) continue;

    if (!connectedProviders.has(number.provider)) {
      problems.push({
        numberId: number.id,
        e164: number.e164,
        kind: "carrier_not_connected",
        detail: `${carrierName(number.provider)} is not connected, so calls to this number cannot reach Bulbula.`,
      });
    } else if (number.inboundAgentId === null) {
      problems.push({
        numberId: number.id,
        e164: number.e164,
        kind: "no_agent",
        detail: "No agent answers it. Callers hear it ring out.",
      });
    } else if (number.agentArchived || number.agentCurrentVersion === null) {
      const name = number.agentName ?? "Its agent";
      problems.push({
        numberId: number.id,
        e164: number.e164,
        kind: "agent_not_live",
        detail: number.agentArchived
          ? `${name} is archived, so nobody answers.`
          : `${name} is still a draft and has never been saved, so it cannot take a call.`,
      });
    }
  }

  return problems;
}

// --------------------------------------------------------------------- attention

export type FailingProvider = {
  readonly kind: ProviderKind;
  readonly provider: string;
  readonly name: string;
  readonly message: string;
};

export type AttentionItem = {
  readonly id: string;
  readonly kind: "provider" | "failed_calls" | "number";
  /** Danger stops calls from working at all; warning degrades them. */
  readonly tone: "danger" | "warning";
  readonly title: string;
  readonly detail: string;
  /** Where the fix is. */
  readonly href: string;
  readonly actionLabel: string;
};

/** How many entries of each kind the page lists before pointing at the full view. */
export const ATTENTION_PER_KIND = 3;

/**
 * Everything that needs a person, in the order to fix it.
 *
 * A provider that fails verification comes first because it explains the failed calls
 * below it, and a misconfigured number comes last because it breaks one entry point
 * rather than every call.
 */
export function buildAttentionItems(input: {
  readonly failingProviders: readonly FailingProvider[];
  readonly failureGroups: readonly FailureGroup[];
  readonly numberProblems: readonly NumberProblem[];
}): readonly AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const provider of input.failingProviders.slice(0, ATTENTION_PER_KIND)) {
    items.push({
      id: `provider:${provider.kind}:${provider.provider}`,
      kind: "provider",
      tone: "danger",
      title: `${provider.name} failed verification`,
      detail: provider.message,
      href: "/settings/providers",
      actionLabel: "Fix connection",
    });
  }

  for (const group of input.failureGroups.slice(0, ATTENTION_PER_KIND)) {
    items.push({
      id: `failed:${group.agentId}:${group.reason}`,
      kind: "failed_calls",
      tone: "danger",
      title: `${group.agentName}: ${group.count} ${group.count === 1 ? "call" : "calls"} failed`,
      detail: group.reason,
      href: `/calls/${group.latestCallId}`,
      actionLabel: "Open latest call",
    });
  }

  for (const problem of input.numberProblems.slice(0, ATTENTION_PER_KIND)) {
    items.push({
      id: `number:${problem.numberId}`,
      kind: "number",
      tone: "warning",
      title: problem.e164,
      detail: problem.detail,
      href: "/numbers",
      actionLabel: problem.kind === "carrier_not_connected" ? "Connect carrier" : "Fix routing",
    });
  }

  return items;
}

// ------------------------------------------------------------------------- setup

export type SetupInput = {
  /** Provider kinds with at least one credential that is not failing verification. */
  readonly connectedKinds: ReadonlySet<ProviderKind>;
  readonly agentCount: number;
  readonly firstAgentId: string | null;
  readonly numberCount: number;
  readonly callCount: number;
};

export type SetupStep = {
  readonly id: "providers" | "agent" | "number" | "test-call";
  readonly title: string;
  readonly detail: string;
  readonly isDone: boolean;
  readonly href: string;
  readonly actionLabel: string;
};

/**
 * The kinds a workspace needs before it can place a call. Knowledge and search providers
 * are not among them: knowledge bases are optional and the built-in store needs no
 * provider, and web search is a tool an agent may turn on.
 */
type RequiredKind = Exclude<ProviderKind, "knowledge" | "search" | "calendar">;

/** The kinds an agent may use but a call never needs. */
const OPTIONAL_KINDS: ReadonlySet<ProviderKind> = new Set(["knowledge", "search", "calendar"]);

const REQUIRED_KINDS = providerKinds.filter(
  (kind): kind is RequiredKind => !OPTIONAL_KINDS.has(kind),
);

const KIND_NAME = {
  stt: "transcription",
  llm: "a model",
  tts: "speech",
  telephony: "telephony",
} as const satisfies Record<RequiredKind, string>;

function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * The first-run checklist, from what is actually in the workspace.
 *
 * Every step is derived from rows, never from a stored "dismissed" flag, so it cannot
 * claim a number was added when it was released, and it comes back if a step is
 * undone. The page hides it by testing `isSetupComplete`.
 */
export function buildSetupSteps(input: SetupInput): readonly SetupStep[] {
  const missing = REQUIRED_KINDS.filter((kind) => !input.connectedKinds.has(kind));

  return [
    {
      id: "providers",
      title: "Connect your providers",
      detail:
        missing.length === 0
          ? "Transcription, a model, speech and telephony are all connected."
          : `Still needed: ${listWords(missing.map((kind) => KIND_NAME[kind]))}.`,
      isDone: missing.length === 0,
      href: "/settings/providers",
      actionLabel: "Connect",
    },
    {
      id: "agent",
      title: "Create an agent",
      detail: input.agentCount > 0 ? "You have an agent." : "Pick a voice and write what it says.",
      isDone: input.agentCount > 0,
      href: "/agents",
      actionLabel: "Create agent",
    },
    {
      id: "number",
      title: "Add a phone number",
      detail:
        input.numberCount > 0
          ? "A number is attached to this workspace."
          : "Import one from your carrier so callers can reach the agent.",
      isDone: input.numberCount > 0,
      href: "/numbers",
      actionLabel: "Add number",
    },
    {
      id: "test-call",
      title: "Make a test call",
      detail:
        input.callCount > 0
          ? "A call has run in this workspace."
          : "Call your agent yourself before anyone else does.",
      isDone: input.callCount > 0,
      href: input.firstAgentId === null ? "/agents" : `/agents/${input.firstAgentId}`,
      actionLabel: "Test agent",
    },
  ];
}

export function isSetupComplete(steps: readonly SetupStep[]): boolean {
  return steps.every((step) => step.isDone);
}
