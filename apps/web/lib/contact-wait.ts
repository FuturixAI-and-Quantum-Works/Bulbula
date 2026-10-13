import {
  contactTimezone,
  formatWindowHour,
  isWithinCallingWindow,
  resolveCallingWindow,
  type CallGuardrails,
} from "@voxai/core";

/**
 * Why a contact is not being dialled right now.
 *
 * ## The point of this module
 *
 * "Waiting" is the least useful thing a campaign page can say. A contact sitting in
 * `pending` is in one of four genuinely different situations, and the operator's next
 * action differs in each: outside the recipient's calling window until morning,
 * serving a retry interval, ready to dial the moment a concurrency slot frees, or
 * stranded because the agent's guardrails cannot be evaluated at all. Only the last
 * one is a problem, and a UI that renders all four identically hides it.
 *
 * So this turns a contact row plus the agent's guardrails into a sentence naming the
 * hour and the zone: "outside the window until 09:00 in Asia/Kolkata". It reuses the
 * exact functions the worker gates the call on — `resolveCallingWindow` and
 * `isWithinCallingWindow` from `@voxai/core` — rather than reimplementing the
 * arithmetic, because a UI that computes the hour differently from the dialler is a UI
 * that confidently states the wrong hour.
 */

export type ContactWait =
  /** Due now, as far as this contact is concerned. */
  | { readonly kind: "due"; readonly detail: string }
  /** Outside the recipient's calling window. */
  | {
      readonly kind: "outside_window";
      readonly detail: string;
      /** The zone the hours were read in, for a caller that wants to show it separately. */
      readonly timezone: string;
    }
  /** Inside the window but serving a retry interval. */
  | { readonly kind: "retry_wait"; readonly detail: string }
  /** The guardrails themselves cannot be applied, so this contact will be skipped. */
  | { readonly kind: "unresolvable"; readonly detail: string };

/**
 * Formats an instant as a wall-clock time in a given zone.
 *
 * The zone is the recipient's, not the reader's. That is the whole point: a retry due
 * at 21:35 India time is the fact an operator in London needs, and rendering it in
 * their own zone is how "why did nothing happen at 5pm" starts.
 */
function formatInZone(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  }).format(at);
}

/**
 * Works out why one pending contact is not being called.
 *
 * `now` is passed in rather than read here so a whole page renders against one
 * instant. A list where each row asks the clock separately can show two contacts in
 * contradictory states when the second crosses an hour boundary mid-render.
 */
export function describeContactWait(params: {
  readonly guardrails: CallGuardrails;
  readonly variables: Readonly<Record<string, string>>;
  readonly nextAttemptAt: Date | null;
  readonly attempts: number;
  readonly now: Date;
}): ContactWait {
  const { guardrails, variables, nextAttemptAt, attempts, now } = params;

  const zone = contactTimezone(variables);
  const window = resolveCallingWindow({ guardrails, contactTimezone: zone });

  if (!window.ok) {
    // An inverted window or an unresolvable fallback zone. The worker refuses to dial
    // and marks the contact skipped rather than guessing an hour, so this is a
    // configuration problem the operator has to fix on the agent.
    return {
      kind: "unresolvable",
      detail: window.error.message,
    };
  }

  // A guardrail that is switched off means the window imposes no wait at all — an
  // explicit opt-out for a callback someone asked for.
  const withinWindow = guardrails.enabled
    ? isWithinCallingWindow(window.value, now)
    : true;

  /*
    A retry interval that has not elapsed. Checked before the window, because the two
    can both apply and the retry is the nearer constraint: a contact whose retry comes
    due tomorrow at 14:00 is not waiting for a window that opens at 09:00.
  */
  if (nextAttemptAt !== null && nextAttemptAt.getTime() > now.getTime()) {
    const dueInZone = formatInZone(nextAttemptAt, window.value.timezone);

    // Whether the retry itself lands inside the window. The scheduler already pushes
    // `nextAttemptAt` forward past a closed window, so a retry due outside one means
    // the row predates that logic or the guardrails changed since — worth describing
    // as a window wait rather than a retry wait, since that is what will actually
    // hold it.
    const retryInsideWindow = guardrails.enabled
      ? isWithinCallingWindow(window.value, nextAttemptAt)
      : true;

    if (!retryInsideWindow) {
      return {
        kind: "outside_window",
        detail: `Attempt ${attempts + 1} is due ${dueInZone}, which is outside the ${formatWindowHour(window.value.startHour)}–${formatWindowHour(window.value.endHour)} window. It will go out when the window next opens in ${window.value.timezone}.`,
        timezone: window.value.timezone,
      };
    }

    return {
      kind: "retry_wait",
      detail:
        attempts === 0
          ? `Held until ${dueInZone} (${window.value.timezone}).`
          : // Naming the attempt number is what distinguishes "we have tried twice" from
            // "we have not started", which the status badge alone does not say.
            `Attempt ${attempts + 1} due ${dueInZone} (${window.value.timezone}).`,
    };
  }

  if (!withinWindow) {
    return {
      kind: "outside_window",
      detail: `Outside the calling window until ${formatWindowHour(window.value.startHour)} in ${window.value.timezone}.`,
      timezone: window.value.timezone,
    };
  }

  return {
    kind: "due",
    detail:
      attempts === 0
        ? "Ready to dial as soon as a slot frees."
        : `Ready to redial as soon as a slot frees. ${attempts} ${attempts === 1 ? "attempt" : "attempts"} so far.`,
  };
}

/**
 * A one-line summary of what a whole campaign is waiting on.
 *
 * For the page header, where the useful statement is not a count of statuses but the
 * reason nothing appears to be happening. A campaign with 200 contacts all outside
 * their window is healthy and looks identical to one that is stuck.
 */
export function summariseWaits(waits: readonly ContactWait[]): string | null {
  if (waits.length === 0) return null;

  const unresolvable = waits.filter((wait) => wait.kind === "unresolvable").length;
  const outsideWindow = waits.filter((wait) => wait.kind === "outside_window").length;
  const retrying = waits.filter((wait) => wait.kind === "retry_wait").length;
  const due = waits.filter((wait) => wait.kind === "due").length;

  // The problem first, when there is one. Everything else here is normal operation.
  if (unresolvable > 0) {
    return `${unresolvable} ${unresolvable === 1 ? "contact" : "contacts"} cannot be dialled because the agent's calling window cannot be applied. They will be skipped.`;
  }

  const parts: string[] = [];
  if (due > 0) parts.push(`${due} ready to dial`);
  if (outsideWindow > 0) parts.push(`${outsideWindow} outside their calling window`);
  if (retrying > 0) parts.push(`${retrying} waiting out a retry interval`);

  return parts.length === 0 ? null : `${parts.join(", ")}.`;
}
