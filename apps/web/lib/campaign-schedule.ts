import { formatWindowHour, type CallGuardrails, type CampaignStatus } from "@voxai/core";
import { formatDateTimeParts } from "./format";

/**
 * The "Schedule" column of the campaigns list: when a campaign began or ended, and the
 * line under it that says what that state means for the phones.
 *
 * Pure so the wording is tested rather than eyeballed. Each status answers a different
 * question: a running campaign is asked when it started and what hours it dials in, a
 * paused one whether its progress is kept, a finished one how long it ran.
 */

export type CampaignSchedule = {
  /** The headline: "Started 29 Oct, 09:02". */
  readonly primary: string;
  /** The line under it. */
  readonly secondary: string;
};

type ScheduleInput = {
  readonly status: CampaignStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
  readonly scheduledAt: Date | null;
  /** The agent's guardrails, or `undefined` when the agent has no saved version. */
  readonly guardrails: CallGuardrails | undefined;
  readonly timezone: string;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** "29 Oct, 09:02" in the workspace's zone. */
function moment(at: Date, timezone: string): string {
  const { date, time } = formatDateTimeParts(at, timezone);
  return `${date}, ${time}`;
}

/** The hours a campaign dials in, as one clause. */
export function describeCallingWindow(guardrails: CallGuardrails | undefined): string {
  if (guardrails === undefined) return "The agent has no saved version yet";
  if (!guardrails.enabled) return "No calling window, so calls go out at any hour";
  return `Calls ${formatWindowHour(guardrails.callStartHour)} to ${formatWindowHour(guardrails.callEndHour)}, local to each contact`;
}

/** How long a finished campaign ran, in the largest unit that is not zero. */
function describeRunLength(startedAt: Date, endedAt: Date): string {
  const elapsed = Math.max(endedAt.getTime() - startedAt.getTime(), 0);
  if (elapsed >= DAY_MS) {
    const days = Math.round(elapsed / DAY_MS);
    return `Ran for ${days} ${days === 1 ? "day" : "days"}`;
  }
  const hours = Math.max(Math.round(elapsed / HOUR_MS), 1);
  return `Ran for ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

export function describeCampaignSchedule(input: ScheduleInput): CampaignSchedule {
  const window = describeCallingWindow(input.guardrails);

  switch (input.status) {
    case "running":
      return {
        primary:
          input.startedAt === null
            ? "Running"
            : `Started ${moment(input.startedAt, input.timezone)}`,
        secondary: window,
      };
    case "paused":
      return {
        primary: `Paused ${moment(input.updatedAt, input.timezone)}`,
        secondary: "Progress is kept. Resume to carry on.",
      };
    case "scheduled":
      return {
        primary:
          input.scheduledAt === null
            ? "Waiting for its start time"
            : `Starts ${moment(input.scheduledAt, input.timezone)}`,
        secondary: window,
      };
    case "draft":
      return {
        primary: "Not started",
        secondary: `Created ${moment(input.createdAt, input.timezone)}`,
      };
    case "completed": {
      const endedAt = input.completedAt ?? input.updatedAt;
      return {
        primary: `Ended ${moment(endedAt, input.timezone)}`,
        secondary:
          input.startedAt === null
            ? "Every contact reached"
            : describeRunLength(input.startedAt, endedAt),
      };
    }
    case "aborted":
      return {
        primary: `Stopped ${moment(input.completedAt ?? input.updatedAt, input.timezone)}`,
        secondary: "The rest will not be called",
      };
  }
}
