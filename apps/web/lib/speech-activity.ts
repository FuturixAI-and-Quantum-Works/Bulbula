/**
 * Who was speaking when, drawn as the strip above a call's transcript.
 *
 * This is speaker activity, not loudness. Nothing in the product measures a recording's
 * amplitude (see `getRecordingPeaks`), and a made-up waveform would send someone to a
 * loud-looking spot to hear silence. What the transcript does record is when each turn
 * began and ended, so each slot of the strip is tall where somebody was speaking, short
 * where nobody was, and coloured by who. The height says "someone is talking", never "this
 * is loud", and the player's caption says so.
 *
 * Pure, and taking plain numbers, so it runs on the server beside the other formatting and
 * the browser only receives two arrays.
 */

/** How many slots the strip is cut into. The scrubber averages down when it has fewer pixels. */
const SLOTS = 120;

/** Height of a slot where someone speaks and of one where nobody does, as a fraction of the strip. */
const SPEECH_LEVEL = 0.72;
const QUIET_LEVEL = 0.14;

export type ActivityTurn = {
  readonly role: "agent" | "user" | "system" | "tool";
  readonly startMs: number;
  readonly endMs: number;
};

export type SpeechActivity = {
  /** One level per slot, `0` to `1`. */
  readonly peaks: readonly number[];
  /** `0` where the agent speaks, `1` where the caller does. Quiet slots are `1`, and short. */
  readonly lanes: readonly (0 | 1)[];
  /** Whether any turn landed on the strip. When none did there is nothing to draw. */
  readonly hasSpeech: boolean;
};

export function speechActivity(
  turns: readonly ActivityTurn[],
  durationSec: number,
): SpeechActivity {
  const lastTurnEnd = turns.reduce((latest, turn) => Math.max(latest, turn.endMs), 0);
  const totalMs = Math.max(durationSec * 1000, lastTurnEnd);
  if (totalMs <= 0) return { peaks: [], lanes: [], hasSpeech: false };

  const slotMs = totalMs / SLOTS;
  const peaks: number[] = [];
  const lanes: (0 | 1)[] = [];
  let hasSpeech = false;

  for (let slot = 0; slot < SLOTS; slot += 1) {
    const from = slot * slotMs;
    const to = from + slotMs;

    // The speaker who holds the most of the slot. A turn shorter than a slot still colours
    // the slot it is in, so a one-word "yes" is not lost between two bars.
    let agentMs = 0;
    let callerMs = 0;
    for (const turn of turns) {
      if (turn.role !== "agent" && turn.role !== "user") continue;
      const overlap = Math.min(turn.endMs, to) - Math.max(turn.startMs, from);
      if (overlap <= 0) continue;
      if (turn.role === "agent") agentMs += overlap;
      else callerMs += overlap;
    }

    if (agentMs === 0 && callerMs === 0) {
      // Grey and short, so a pause never borrows the agent's colour while it is heard.
      peaks.push(QUIET_LEVEL);
      lanes.push(1);
      continue;
    }
    hasSpeech = true;
    peaks.push(SPEECH_LEVEL);
    lanes.push(callerMs > agentMs ? 1 : 0);
  }

  return { peaks, lanes, hasSpeech };
}
