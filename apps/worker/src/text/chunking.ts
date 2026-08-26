/**
 * Splitting a document into chunks worth embedding.
 *
 * ## Why recursive boundary splitting, and not fixed windows
 *
 * The naive strategy is a sliding window of N characters. It is one line of code and
 * it degrades retrieval badly, for a reason specific to what these chunks are *for*:
 * the agent quotes them aloud, mid-call. A chunk that begins "…and that voids the
 * warranty" has lost the sentence that said what "that" was, so the agent either
 * reads a fragment to the caller or the retriever ranks it low and the answer is
 * never found. Cutting mid-word is worse still, and a fixed window does it
 * constantly.
 *
 * So this splits on the largest natural boundary that fits, descending: paragraph
 * break, then line break, then sentence end, then word, and only as a last resort
 * mid-word. The effect is that a chunk almost always begins at the start of a
 * sentence and ends at the end of one, which is what makes it quotable.
 *
 * Descending through *several* separators rather than picking one is what handles the
 * range of documents a customer actually uploads. A policy PDF is paragraphs; a
 * product catalogue is one-line rows with no paragraph breaks at all; a scraped page
 * is often a single wall of text with sentences and nothing else. One separator
 * serves one of those three well and the other two badly.
 *
 * ## Why overlap
 *
 * `knowledgeBase.chunkOverlap` defaults to 128 characters against a 512 chunk, and
 * the schema's own comment gives the reason: an answer that spans a boundary is lost
 * if neither side contains it whole. Overlap is duplicated storage bought to avoid
 * that, and a quarter of the chunk is the usual ratio — enough to carry a sentence or
 * two of the preceding context.
 *
 * The overlap is taken back from the *end* of the previous chunk, snapped forward to
 * a word boundary so the next chunk does not begin mid-word.
 *
 * ## Determinism
 *
 * Nothing here reads a clock, a random source, or any state outside its arguments.
 * Re-ingesting a source must produce byte-identical chunks, because the handler keys
 * a chunk on `(source_id, ordinal)` — a splitter whose output shifted between runs
 * would leave orphaned rows and rewrite ordinals that other chunks were fetched
 * relative to.
 */

export type ChunkOptions = {
  /** Target characters per chunk, from `knowledgeBase.chunkSize`. */
  readonly chunkSize: number;
  /** Characters of the previous chunk to repeat, from `knowledgeBase.chunkOverlap`. */
  readonly chunkOverlap: number;
};

export type TextChunk = {
  /** Position within the source, matching `knowledgeChunk.ordinal`. */
  readonly ordinal: number;
  readonly content: string;
  /** Offset of this chunk's first character in the normalised source text. */
  readonly startOffset: number;
};

/**
 * Separators in descending order of how much structure they preserve.
 *
 * The sentence pattern requires a following space, so "3.5 inches" and "Inc. Ltd"
 * are not treated as sentence ends. It is not perfect — no regex is, for
 * abbreviations — but the failure mode of a false sentence break is a slightly short
 * chunk, which is harmless, where a false *negative* only means falling through to
 * the word boundary.
 */
const separators = [
  /** Paragraph break. */
  "\n\n",
  /** Line break, for the catalogue-style documents that have no paragraphs. */
  "\n",
  /** Sentence end. */
  ". ",
  "? ",
  "! ",
  /** Word. */
  " ",
] as const;

/**
 * Normalises whitespace without destroying paragraph structure.
 *
 * Two things this must not do: collapse `\n\n` into a space, which would remove the
 * best separator before splitting even starts, and leave `\r\n` in place, which makes
 * the `\n\n` pattern miss every paragraph break in a Windows-authored file. Both are
 * silent — the chunks come out plausible and the boundaries are all wrong.
 */
export function normaliseText(raw: string): string {
  return (
    raw
      .replace(/\r\n?/g, "\n")
      // Three or more newlines carry no more structure than two, and they waste
      // chunk budget.
      .replace(/\n{3,}/g, "\n\n")
      // Tabs and runs of spaces, but never newlines.
      .replace(/[^\S\n]+/g, " ")
      // Trailing spaces before a newline would otherwise defeat the `"\n\n"` match.
      .replace(/ +\n/g, "\n")
      .replace(/\n +/g, "\n")
      .trim()
  );
}

/**
 * The best split point at or before `limit`, searching the separators in order.
 *
 * Returns the index *after* the separator, so the separator stays with the chunk that
 * precedes it — a sentence keeps its full stop.
 *
 * `-1` means no separator was found, and the caller cuts at `limit`. That happens on
 * text with no spaces at all: a base64 blob, or Chinese and Japanese, which are
 * written without them. Cutting mid-character is not a risk despite that, because
 * JavaScript string indices are UTF-16 code units and the split points here are
 * always at a code-unit boundary; the worst case is splitting a surrogate pair, which
 * is why `isSafeSplit` guards it.
 */
function findSplit(text: string, limit: number): number {
  for (const separator of separators) {
    const index = text.lastIndexOf(separator, limit);
    // `> 0` rather than `>= 0`: a separator at index 0 would produce an empty chunk
    // and make no progress, which is how a splitter loops forever.
    if (index > 0) {
      const after = index + separator.length;
      if (after <= limit && isSafeSplit(text, after)) return after;
    }
  }
  return -1;
}

/**
 * Whether cutting at `index` would break a surrogate pair.
 *
 * An emoji or a rarely-used CJK character is two UTF-16 code units, and splitting
 * between them produces a lone surrogate — which is not valid text, survives a
 * database write, and then renders as a replacement character in whatever the agent
 * reads out.
 */
function isSafeSplit(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return true;
  const before = text.charCodeAt(index - 1);
  // A high surrogate immediately before the cut means the low half follows.
  return !(before >= 0xd800 && before <= 0xdbff);
}

/**
 * Splits normalised text into overlapping chunks.
 *
 * `chunkOverlap` is clamped below `chunkSize`: an overlap at or above the chunk size
 * makes each chunk start at or before the previous one, which never terminates. The
 * schema permits the combination — both are independent integer columns — so this is
 * the only place that catches it, and it clamps rather than throwing because a
 * badly-configured knowledge base should still ingest.
 */
export function chunkText(raw: string, options: ChunkOptions): readonly TextChunk[] {
  const text = normaliseText(raw);
  if (text === "") return [];

  const size = Math.max(1, Math.floor(options.chunkSize));
  // At most half the chunk. Beyond that the duplication cost outruns the benefit,
  // and it is the bound that guarantees forward progress below.
  const overlap = Math.min(Math.max(0, Math.floor(options.chunkOverlap)), Math.floor(size / 2));

  // A document that fits in one chunk is returned whole. Worth an early exit rather
  // than falling through the loop: it is the common case for a scraped FAQ answer,
  // and it guarantees such a document is never split by an off-by-one.
  if (text.length <= size) {
    return [{ ordinal: 0, content: text, startOffset: 0 }];
  }

  const chunks: TextChunk[] = [];
  let start = 0;
  let ordinal = 0;

  while (start < text.length) {
    const remaining = text.length - start;

    if (remaining <= size) {
      chunks.push({ ordinal, content: text.slice(start), startOffset: start });
      break;
    }

    const window = text.slice(start, start + size);
    const split = findSplit(window, size);
    // No separator, or one so early it would make a tiny chunk: cut at the size.
    // The `size / 4` floor stops a stray newline near the start of a long paragraph
    // from producing a run of near-empty chunks.
    //
    // `safeHardCut` is given the absolute offset rather than the window, because
    // `isSafeSplit` has to see the character *following* the cut to know whether it is
    // splitting a surrogate pair — and at the end of the window slice there is nothing
    // following, so every hard cut would look safe.
    const cut = split > size / 4 ? split : safeHardCut(text, start, size);

    const content = text.slice(start, start + cut).trim();
    if (content !== "") {
      chunks.push({ ordinal, content, startOffset: start });
      ordinal += 1;
    }

    const nextStart = start + cut - overlap;
    // Forward progress, guaranteed. `overlap <= size / 2` and `cut > size / 4` do
    // not quite imply `nextStart > start` at every size, and a splitter that stalls
    // hangs the ingest job rather than failing it, which is far harder to diagnose.
    //
    // Only the overlapped start is snapped forward to a word boundary. With no overlap
    // the next start is already exactly where the previous chunk ended — usually just
    // after a separator — and snapping it would skip the first word of the next chunk.
    start =
      nextStart > start ? (overlap > 0 ? snapToWord(text, nextStart) : nextStart) : start + cut;
  }

  return chunks;
}

/**
 * A hard cut `limit` characters into `text` from `start`, stepped back one if it would
 * break a surrogate pair.
 *
 * Takes the absolute offset rather than a pre-sliced window on purpose. `isSafeSplit`
 * decides by looking at the character before the cut, and it treats the end of the
 * string as always safe — so asking it about a window slice makes every hard cut look
 * safe, since the cut always lands at that slice's end. The bug is invisible in output
 * that merely looks right: the chunk boundary lands between the two halves of an emoji
 * and each side keeps a lone surrogate.
 */
function safeHardCut(text: string, start: number, limit: number): number {
  return isSafeSplit(text, start + limit) ? limit : limit - 1;
}

/**
 * Moves an overlap start forward to the next word boundary.
 *
 * Without this, overlap of a fixed character count begins mid-word roughly as often
 * as not, and the embedded chunk opens with a fragment like "arranty is void" —
 * which is noise in the vector and reads badly if the chunk is ever shown.
 *
 * Bounded to 40 characters of search so a run of text with no spaces cannot walk
 * the start far enough forward to lose content between chunks.
 */
function snapToWord(text: string, from: number): number {
  if (from <= 0 || from >= text.length) return from;
  const limit = Math.min(from + 40, text.length);
  for (let index = from; index < limit; index += 1) {
    const character = text[index];
    if (character === " " || character === "\n") return index + 1;
  }
  return from;
}
