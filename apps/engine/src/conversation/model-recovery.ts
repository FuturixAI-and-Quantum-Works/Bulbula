import type { LanguageTag } from "@voxai/core";

/**
 * Keeping the caller from sitting in silence when the model does not answer.
 *
 * A model stream has no timeout of its own (`openEventStream` leaves the bound to the
 * caller), so a provider that accepts a request and then sends nothing held the turn open
 * for as long as the caller stayed. On a live Sarvam call the caller spoke two seconds in,
 * heard nothing for sixteen, and hung up, and nothing was logged because nothing failed.
 * `withStallTimeout` turns that into a failure the session can act on: retry once, then
 * say `recoveryLine` rather than nothing.
 */

/** How long a reply may go without an event before it is given up on. */
export type StallTiming = {
  /** Until the first event. Covers the model reading the prompt, so it is the longer one. */
  readonly firstEventMs: number;
  /** Between events once a reply is streaming. */
  readonly idleMs: number;
};

/** What `withStallTimeout` yields in place of the event that never came. */
export type Stalled = { readonly type: "stalled"; readonly afterMs: number };

/**
 * Passes `source` through, ending it with a `stalled` marker if an event is late.
 *
 * `onStall` must abort the request behind `source`: an async generator waiting on a
 * network read cannot be stopped from outside, and its pending read would otherwise keep
 * the socket open. The read's rejection after that abort is expected, so it is caught.
 */
export async function* withStallTimeout<Event>(
  source: AsyncIterable<Event>,
  timing: StallTiming,
  onStall: () => void,
): AsyncGenerator<Event | Stalled> {
  const iterator = source[Symbol.asyncIterator]();
  let limitMs = timing.firstEventMs;
  let isExhausted = false;

  try {
    for (;;) {
      const next = iterator.next();
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<"late">((resolve) => {
        timer = setTimeout(() => resolve("late"), limitMs);
      });
      // eslint-disable-next-line no-await-in-loop -- one event at a time, in order
      const result = await Promise.race([next, late]).finally(() => clearTimeout(timer));

      if (result === "late") {
        next.catch(() => {});
        isExhausted = true;
        onStall();
        yield { type: "stalled", afterMs: limitMs };
        return;
      }
      if (result.done === true) {
        isExhausted = true;
        return;
      }
      limitMs = timing.idleMs;
      yield result.value;
    }
  } finally {
    // The consumer stopped early, as a barge-in does: let the source release its socket.
    if (!isExhausted) {
      Promise.resolve(iterator.return?.()).catch(() => {});
    }
  }
}

/**
 * What the agent says when it could not produce a reply, so the caller is asked to go on
 * rather than left wondering whether anyone is there.
 *
 * By bare language, as `lookupFiller` is. English stands in for a language nobody has
 * written one for, because any words are better than silence on a phone line.
 */
const RECOVERY_LINES = new Map([
  ["hi", "माफ़ कीजिए, क्या आप एक बार फिर से बता सकते हैं?"],
  ["en", "Sorry, could you say that again?"],
]);

export function recoveryLine(language: LanguageTag): string {
  return (
    RECOVERY_LINES.get(language.split("-")[0] ?? language) ?? "Sorry, could you say that again?"
  );
}
