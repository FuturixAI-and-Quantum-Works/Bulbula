import { formatWindowHour, type CallGuardrails } from "@voxai/core";

/**
 * A campaign's settings, said as one sentence a person can check before pressing the
 * button that places real calls.
 *
 * Pure so the form's summary card and a test read the same wording: the sentence is
 * the last thing a user sees before committing, and a wrong figure in it is worse
 * than no sentence.
 */

/** One retry gap as it reads in a sentence: "+45m", "+4h", "+2d". */
export function formatRetryGap(minutes: number): string {
  if (minutes < 60) return `+${minutes}m`;
  if (minutes < 1_440) return `+${Math.round(minutes / 60)}h`;
  return `+${Math.round(minutes / 1_440)}d`;
}

/** "+45m and +4h", "+45m, +4h and +1d". */
function joinGaps(minutes: readonly number[]): string {
  const gaps = minutes.map(formatRetryGap);
  const last = gaps.at(-1);
  if (last === undefined) return "";
  if (gaps.length === 1) return last;
  return `${gaps.slice(0, -1).join(", ")} and ${last}`;
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export type CampaignPlanInput = {
  readonly contactCount: number;
  readonly numberCount: number;
  readonly concurrency: number;
  readonly maxRetries: number;
  readonly retryGapsMinutes: readonly number[];
  /** The chosen agent's guardrails, or undefined before an agent is chosen. */
  readonly guardrails: CallGuardrails | undefined;
};

export type CampaignPlan = {
  readonly contacts: string;
  readonly from: string;
  readonly pace: string;
  readonly retries: string;
  readonly window: string;
};

export function describeCampaignPlan(input: CampaignPlanInput): CampaignPlan {
  const { guardrails } = input;

  return {
    contacts: plural(input.contactCount, "contact", "contacts"),
    from:
      input.numberCount === 0
        ? "the provider's default number"
        : plural(input.numberCount, "number", "numbers"),
    pace: `${input.concurrency.toLocaleString("en-US")} at a time`,
    retries:
      input.maxRetries === 0
        ? "no retries"
        : `${plural(input.maxRetries, "retry", "retries")} at ${joinGaps(input.retryGapsMinutes.slice(0, input.maxRetries))}`,
    window:
      guardrails === undefined
        ? "within the agent's calling window"
        : !guardrails.enabled
          ? "at any hour"
          : `within ${formatWindowHour(guardrails.callStartHour)}-${formatWindowHour(guardrails.callEndHour)} local`,
  };
}

/** "Calls 1,240 contacts from 2 numbers, 3 at a time, 2 retries at +45m and +4h, within 09:00-21:00 local". */
export function describeCampaignPlanSentence(input: CampaignPlanInput): string {
  const plan = describeCampaignPlan(input);
  return `Calls ${plan.contacts} from ${plan.from}, ${plan.pace}, ${plan.retries}, ${plan.window}`;
}
