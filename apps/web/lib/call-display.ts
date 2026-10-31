/**
 * How a call's enums are shown to a person.
 *
 * Lives in the app rather than in `@voxai/ui` because every table here is a
 * product concept: a primitive that knows what `voicemail_detected` means has
 * stopped being a primitive. It is also not in `@voxai/core`, because core is
 * shared with the engine and the worker and neither of them renders anything —
 * copy in a runtime-agnostic contract package is copy that gets imported by a
 * telephony webhook handler.
 *
 * Every map here is `satisfies Record<TheEnum, …>`, which is the load-bearing
 * part: adding a status or a hangup reason to `@voxai/core` becomes a compile
 * error in this file rather than a call that renders with a blank cell.
 */

import type { CallDirection, CallStatus, HangupReason } from "@voxai/core";
import type { BadgeTone, StatusTone, TextTone } from "@voxai/ui";

/**
 * Core's twelve statuses onto `Status`'s dot colours.
 *
 * The colour is a hint and the word beside it is the fact, so the mapping can
 * collapse states that look alike to someone scanning a list:
 *
 * - `in_progress` is `live`, the blue that is reserved for a call happening right now.
 *   It is never red, so a screen of live calls does not read as an incident.
 * - `scheduled`, `queued`, and `initiated` all read as "not started yet" (neutral).
 *   They differ in *whose* problem a stuck call is (see the note in `call.ts`), which
 *   matters when debugging one call and not when scanning a hundred.
 * - `disconnected` is danger rather than success. A dropped media stream leaves a
 *   truncated transcript and a possibly incomplete recording, so treating it as a
 *   normal ending would be a lie about the data.
 * - `busy` and `rejected` are warning: the callee declined, which is not a fault in
 *   our system but is not a connected call either.
 * - `canceled` and `no_answer` are neutral. Nothing happened and nothing went wrong.
 */
const statusTone = {
  scheduled: "neutral",
  queued: "neutral",
  initiated: "neutral",
  ringing: "info",
  in_progress: "live",
  completed: "success",
  no_answer: "neutral",
  busy: "warning",
  rejected: "warning",
  disconnected: "danger",
  failed: "danger",
  canceled: "neutral",
} as const satisfies Record<CallStatus, StatusTone>;

/**
 * The word shown for each status.
 *
 * Written as the outcome a user would say out loud, which is why `no_answer` is
 * "No answer" rather than "Not answered", and why `in_progress` is "Live" — that
 * is what someone watching the phones calls it.
 */
const statusLabel = {
  scheduled: "Scheduled",
  queued: "Queued",
  initiated: "Dialling",
  ringing: "Ringing",
  in_progress: "Live",
  completed: "Completed",
  no_answer: "No answer",
  busy: "Busy",
  rejected: "Rejected",
  disconnected: "Dropped",
  failed: "Failed",
  canceled: "Canceled",
} as const satisfies Record<CallStatus, string>;

export function callStatusTone(status: CallStatus): StatusTone {
  return statusTone[status];
}

export function callStatusLabel(status: CallStatus): string {
  return statusLabel[status];
}

/**
 * The status a list shows for a call, given whether `isUnfinishedCall` holds for it.
 *
 * A row stranded in `ringing` or `in_progress` reads "Unfinished" in neutral, on Home and
 * in the call log alike. Its real end was never recorded, so "Live" would put a clock on
 * a call from months ago, and "Dropped" or "No answer" would claim an ending nobody saw.
 */
export function shownCallStatus(
  status: CallStatus,
  isUnfinished: boolean,
): { readonly label: string; readonly tone: StatusTone } {
  return isUnfinished
    ? { label: "Unfinished", tone: "neutral" }
    : { label: statusLabel[status], tone: statusTone[status] };
}

/**
 * What an unfinished call means, for its detail page. Its stored status still says it is
 * ringing or connected, so the status's own explanation would describe a call in progress.
 */
export const UNFINISHED_CALL_EXPLANATION =
  "This call never reported its end, so how it finished is unknown.";

/**
 * What each status means, for a detail page where there is room to say.
 *
 * Only the ones that are genuinely ambiguous. "Completed" needs no gloss;
 * "Dropped" and "Dialling" do, and the distinction between a call our dispatcher
 * is holding and one the carrier has is invisible without being told.
 */
const statusExplanation = {
  scheduled: "Accepted and waiting for its scheduled time.",
  queued: "With our dispatcher, not yet handed to the carrier.",
  initiated: "The carrier accepted it and is dialling.",
  ringing: "The number is ringing.",
  in_progress: "Connected. Audio is flowing and the agent is talking.",
  completed: "Ended normally.",
  no_answer: "Rang out without being answered.",
  busy: "The line was busy.",
  rejected: "The person being called declined it.",
  disconnected:
    "The audio stream dropped while the call was still up, so the transcript stops mid-conversation and the recording may be incomplete.",
  failed: "Never connected. The error below says why.",
  canceled: "Stopped before it was placed, by a user or by a campaign being aborted.",
} as const satisfies Record<CallStatus, string>;

export function callStatusExplanation(status: CallStatus): string {
  return statusExplanation[status];
}

/**
 * Hangup reasons in plain language.
 *
 * This is the most-read field on the page, and the enum name alone is not
 * readable: "the agent hung up on 40% of calls" and "callers hung up on 40% of
 * calls" are the same duration and opposite problems, and the difference is one
 * underscore apart in the raw value. So each gets a short label for a table cell
 * and a sentence saying what actually happened and, where there is one, what to do
 * about it.
 */
const hangupCopy = {
  caller_hangup: {
    label: "Caller hung up",
    detail: "The person on the other end ended the call.",
  },
  agent_completed: {
    label: "Agent finished",
    detail: "The agent judged the conversation complete and ended it.",
  },
  silence_timeout: {
    label: "Silence timeout",
    detail:
      "Nobody spoke for longer than this agent waits, so it hung up. Often a caller who put the phone down without ending the call.",
  },
  max_duration: {
    label: "Hit time limit",
    detail:
      "The call reached the maximum duration configured for this agent and was cut off — so it ended mid-conversation rather than by agreement.",
  },
  voicemail_detected: {
    label: "Voicemail",
    detail:
      "An answering machine picked up, so the agent stopped rather than talking to a machine.",
  },
  transferred: {
    label: "Transferred",
    detail: "Handed to a human or another number. The transcript ends where the handover happened.",
  },
  stopped_by_user: {
    label: "Stopped manually",
    detail: "Someone ended this call from the dashboard or through the API.",
  },
  provider_failure: {
    label: "Provider failed",
    detail:
      "A transcription, model, or speech provider failed mid-call and the agent could not carry on. Worth checking that provider's status.",
  },
  network_failure: {
    label: "Network failure",
    detail: "The audio stream dropped. The transcript and recording are likely incomplete.",
  },
  unknown: {
    label: "Unknown",
    detail:
      "Nothing in the call log said why this ended. Worth investigating rather than ignoring — it usually means an unhandled provider event.",
  },
} as const satisfies Record<HangupReason, { label: string; detail: string }>;

export function hangupLabel(reason: HangupReason): string {
  return hangupCopy[reason].label;
}

export function hangupDetail(reason: HangupReason): string {
  return hangupCopy[reason].detail;
}

/**
 * Which hangup reasons are a problem worth flagging.
 *
 * Used to tone the badge. A caller hanging up is the ordinary end of a call and
 * must not be colored as a fault, while a provider failure genuinely is one. The
 * amber set is the interesting middle: nothing broke, but the call did not end the
 * way it was meant to.
 */
const hangupTone = {
  caller_hangup: "neutral",
  agent_completed: "success",
  silence_timeout: "warning",
  max_duration: "warning",
  voicemail_detected: "warning",
  transferred: "info",
  stopped_by_user: "neutral",
  provider_failure: "danger",
  network_failure: "danger",
  unknown: "warning",
} as const satisfies Record<HangupReason, BadgeTone>;

export function hangupBadgeTone(reason: HangupReason): BadgeTone {
  return hangupTone[reason];
}

/**
 * The same judgement as a text colour, for the outcome column of a table.
 *
 * Plain coloured words rather than a badge: a status dot already sits at the start
 * of the row, and a second bordered pill gave every row two marks of equal weight.
 * Only the reasons that are a problem get colour, so the column stays quiet until
 * something in it needs the eye.
 */
export function hangupTextTone(reason: HangupReason): TextTone {
  switch (hangupTone[reason]) {
    case "danger":
      return "danger";
    case "warning":
      return "warning";
    default:
      return "muted";
  }
}

const directionLabel = {
  inbound: "Inbound",
  outbound: "Outbound",
  web: "Test call",
} as const satisfies Record<CallDirection, string>;

export function callDirectionLabel(direction: CallDirection): string {
  return directionLabel[direction];
}

const directionPhrase = {
  inbound: "Inbound call to",
  outbound: "Outbound call by",
  web: "Test call with",
} as const satisfies Record<CallDirection, string>;

/**
 * What a call page's header says the call was, ahead of the agent's name: "Outbound call by
 * Renewal outreach". Worded around the agent because the number is already the page's title,
 * and "Outbound to" an agent would read as though the call had gone to it.
 */
export function callDirectionPhrase(direction: CallDirection): string {
  return directionPhrase[direction];
}

/**
 * A one-line description of a test call's endpoints.
 *
 * A web call is the in-browser test call from the agent builder. It has no number on
 * either end, and rendering two em dashes in the from and to columns reads as missing
 * data rather than as the correct answer.
 */
export const WEB_CALL_ENDPOINT = "Browser test";

/**
 * Which of the four response stages was the slow one.
 *
 * The whole reason the stages are stored separately: each has a different fix, so
 * naming the dominant one is more useful than any total. Returns null when no
 * stage stands out, rather than picking a winner from four similar numbers and
 * implying a problem that is not there.
 */
export type LatencyStage = "transcriber" | "llm" | "synthesizer";

/**
 * How much of the summed stage time one stage must hold to be called the
 * bottleneck.
 *
 * Half, because with three stages an even split is a third each: a stage at 50%
 * is carrying materially more than its share, while a stage at 40% is within the
 * range of normal variation and flagging it would train the reader to ignore the
 * flag.
 */
const BOTTLENECK_SHARE = 0.5;

export function slowestStage(latency: {
  readonly transcriberMs: number;
  readonly llmMs: number;
  readonly synthesizerMs: number;
}): LatencyStage | null {
  const stages = [
    { stage: "transcriber", value: latency.transcriberMs },
    { stage: "llm", value: latency.llmMs },
    { stage: "synthesizer", value: latency.synthesizerMs },
  ] as const;

  const total = stages.reduce((sum, entry) => sum + entry.value, 0);
  if (total === 0) return null;

  // `reduce` rather than a sort, since only the maximum is wanted and a sort would
  // allocate a second array to answer a question about one element.
  const worst = stages.reduce((peak, entry) => (entry.value > peak.value ? entry : peak));
  return worst.value / total >= BOTTLENECK_SHARE ? worst.stage : null;
}

/**
 * What a slow stage means and what to do about it.
 *
 * The reason the four stages are measured separately at all, stated where the user
 * sees the number: each has a different fix, and a total tells them nothing about
 * which one to reach for.
 */
const stageAdvice = {
  transcriber: {
    label: "Transcription",
    detail:
      "Most of the wait was deciding the caller had finished speaking. Tighten this agent's endpointing to cut it.",
  },
  llm: {
    label: "Model",
    detail:
      "Most of the wait was the model composing its reply. A smaller or faster model is the usual fix.",
  },
  synthesizer: {
    label: "Speech",
    detail:
      "Most of the wait was generating audio. A smaller synthesis buffer gets the first word out sooner.",
  },
} as const satisfies Record<LatencyStage, { label: string; detail: string }>;

export function stageLabel(stage: LatencyStage): string {
  return stageAdvice[stage].label;
}

export function stageDetail(stage: LatencyStage): string {
  return stageAdvice[stage].detail;
}

/**
 * The threshold above which a response is worth pointing at, in milliseconds.
 *
 * 1200ms end to end is roughly where a caller stops experiencing a conversation
 * and starts experiencing a wait — past that people say "hello?" and talk over the
 * agent's first word. Used to mark individual turns, not to fail anything.
 */
export const SLOW_RESPONSE_MS = 1200;

/**
 * Transcriber confidence below which a user turn is worth flagging.
 *
 * A low score is the explanation for an agent reply that looks like a
 * non-sequitur: the agent answered what it heard, and what it heard was wrong. Set
 * at 0.7 because that is roughly where a telephony-band transcript starts
 * containing whole wrong words rather than just uncertain punctuation.
 */
export const LOW_CONFIDENCE = 0.7;

/**
 * The status filter's options, in lifecycle order.
 *
 * Ordered as a call progresses rather than alphabetically, because that is how
 * someone thinks about which one they want.
 *
 * Here rather than in `lib/queries/calls.ts` because the filter bar is a client
 * component, and this module imports only types from `@voxai/core`. Importing it
 * from the query module would pull the Drizzle schema and the `pg` driver into the
 * browser bundle, which fails the build.
 */
export const STATUS_FILTER_ORDER = [
  "in_progress",
  "completed",
  "no_answer",
  "busy",
  "rejected",
  "disconnected",
  "failed",
  "canceled",
  "scheduled",
  "queued",
  "initiated",
  "ringing",
] as const satisfies readonly CallStatus[];
