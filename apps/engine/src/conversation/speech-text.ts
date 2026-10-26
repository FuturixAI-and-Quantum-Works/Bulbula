/**
 * Turning a streamed model reply into text the synthesizer can speak.
 *
 * ## Why a sentence at a time
 *
 * Synthesis used to start only once `bufferSize` characters had arrived. At the default
 * of 220, a short first sentence such as "Ji, bilkul." waited for most of the reply to be
 * generated before the caller heard anything. A sentence is the smallest piece a voice
 * can intone correctly, so the reply is handed over at each sentence end, and
 * `bufferSize` only caps a run-on sentence that never ends.
 *
 * ## Why markdown is stripped here
 *
 * Models write for a screen. A reply with `**ZeroDesk**`, bullet points or an emoji is
 * read aloud symbol by symbol, or with pauses in odd places. The prompt asks for plain
 * speech, and this catches whatever the model writes anyway.
 */

/**
 * The end of a sentence: a terminal mark, the Devanagari danda included, followed by
 * whitespace. A mark right after a digit is skipped so a numbered list's "1. " is not
 * spoken as a sentence on its own. A newline also ends a piece, since models put list
 * items and headings on lines of their own.
 */
const sentenceEnd = /(?<!\d)[.!?।॥](?=\s)|\n/g;

/** A buffered reply split into what is ready to speak and what must wait. */
export type SpeakableSplit = {
  /** Empty when nothing is ready yet. */
  readonly speak: string;
  readonly rest: string;
};

/**
 * Splits off the part of `buffered` that is ready to speak.
 *
 * Everything up to the last sentence end is ready. With no sentence end, the text is
 * held until it reaches `maxChars`, then cut at the last space so no word is split.
 */
export function takeSpeakable(buffered: string, maxChars: number): SpeakableSplit {
  let cut = -1;
  for (const match of buffered.matchAll(sentenceEnd)) {
    cut = match.index + match[0].length;
  }

  if (cut === -1 && buffered.length >= maxChars) {
    const space = buffered.lastIndexOf(" ", maxChars);
    cut = space > 0 ? space + 1 : maxChars;
  }

  if (cut === -1) return { speak: "", rest: buffered };
  return { speak: buffered.slice(0, cut), rest: buffered.slice(cut) };
}

/**
 * Removes what a voice should not read out: markdown emphasis, headings, bullets,
 * link syntax, code ticks and emoji.
 *
 * Single underscores are kept because they appear in email addresses. Whitespace,
 * newlines included, collapses to single spaces, and the pieces of one reply are
 * joined as they arrive, so the text is not trimmed here.
 */
export function toSpokenText(text: string): string {
  return (
    text
      // The engine's own note on a cut-off reply (`INTERRUPTED_MARKER`), if the model ever
      // copies it: it is meant for the model, never for the caller's ear.
      .replace(/\[interrupted\]/gi, "")
      // A link reads as its label.
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      // Headings and bullets, at the start of a line.
      .replace(/(^|\n)[ \t]*#{1,6}[ \t]+/g, "$1")
      .replace(/(^|\n)[ \t]*[-*•+][ \t]+/g, "$1")
      // Emphasis and code.
      .replace(/\*+|`+|~~|__/g, "")
      .replace(/[\p{Extended_Pictographic}️]/gu, "")
      .replace(/\s+/g, " ")
  );
}
