/**
 * The calling window, re-exported from `@voxai/core`.
 *
 * This module used to own the implementation. It moved to `@voxai/core` because a
 * third caller appeared: the dashboard's campaign detail page has to *explain* a
 * wait this logic causes — "outside the window until 09:00 in Asia/Kolkata" rather
 * than "waiting" — and per `AGENTS.md` §4 a contract two runtimes share belongs in
 * core rather than being copied. A copy in the web app could disagree with the one
 * that actually gates the call, and the disagreement would show up as a UI
 * confidently stating the wrong hour.
 *
 * The file stays as a re-export rather than being deleted so the call sites here
 * keep reading `../scheduling/calling-window`, which is where a reader of the
 * dialling path looks for it.
 */
export {
  type CallingWindow,
  formatWindowHour,
  isValidTimezone,
  isWithinCallingWindow,
  mayCallNow,
  millisecondsUntilWindowOpens,
  resolveCallingWindow,
} from "@voxai/core";
