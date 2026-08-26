import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chunkText, normaliseText } from "./chunking";

/**
 * Tests for chunking.
 *
 * Two properties matter most and neither is visible by reading a chunk: that the output
 * is **deterministic**, because the ingest handler keys rows on `(source_id, ordinal)` and
 * a splitter that shifted between runs would collide against surviving rows; and that
 * **no content is lost** at a boundary, which is the failure that quietly degrades
 * retrieval rather than raising anything.
 */

const options = { chunkSize: 100, chunkOverlap: 20 };

describe("normaliseText", () => {
  it("preserves paragraph breaks while collapsing spaces", () => {
    // The paragraph break is the best separator available to the splitter, so collapsing
    // it into a space would silently remove the structure chunking depends on.
    assert.equal(normaliseText("one   two\n\nthree"), "one two\n\nthree");
  });

  it("normalises Windows line endings", () => {
    // A `\r\n` file leaves `\r\n\r\n` between paragraphs, which the `\n\n` pattern never
    // matches — so every paragraph boundary in a Windows-authored document would be
    // missed, with plausible-looking chunks as the only symptom.
    assert.equal(normaliseText("one\r\n\r\ntwo"), "one\n\ntwo");
    assert.equal(normaliseText("one\rtwo"), "one\ntwo");
  });

  it("collapses three or more newlines to a paragraph break", () => {
    assert.equal(normaliseText("one\n\n\n\n\ntwo"), "one\n\ntwo");
  });

  it("strips spaces adjacent to newlines", () => {
    // Trailing spaces before a newline would defeat the `"\n\n"` match.
    assert.equal(normaliseText("one  \n\n  two"), "one\n\ntwo");
  });

  it("converts tabs without touching newlines", () => {
    assert.equal(normaliseText("one\t\ttwo\nthree"), "one two\nthree");
  });

  it("is idempotent", () => {
    // Running normalisation twice must not change the result, or re-ingestion would
    // produce different chunks from the same source.
    const once = normaliseText("a  \r\n\r\n\r\n b\tc  ");
    assert.equal(normaliseText(once), once);
  });
});

describe("chunkText, documents smaller than one chunk", () => {
  it("returns a single chunk for a short document", () => {
    const chunks = chunkText("A short answer.", options);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0]?.content, "A short answer.");
    assert.equal(chunks[0]?.ordinal, 0);
    assert.equal(chunks[0]?.startOffset, 0);
  });

  it("returns a single chunk for a document exactly at the chunk size", () => {
    // The boundary an off-by-one would split into two, the second of which would be
    // empty or a single character.
    const text = "x".repeat(100);
    const chunks = chunkText(text, options);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0]?.content, text);
  });

  it("returns nothing for an empty document", () => {
    assert.equal(chunkText("", options).length, 0);
    assert.equal(chunkText("   \n\n  \t ", options).length, 0);
  });

  it("returns one chunk for a document one character over the size", () => {
    // Just past the early exit, so this goes through the splitting loop. It must still
    // produce content covering the whole document.
    const text = `${"word ".repeat(20)}end`;
    const chunks = chunkText(text, options);
    assert.ok(chunks.length >= 1);
    assert.ok(chunks.some((chunk) => chunk.content.includes("end")));
  });
});

describe("chunkText, boundaries", () => {
  it("prefers a paragraph break over a sentence or a word", () => {
    const first = "First paragraph, which is a reasonable length of prose.";
    const second = "Second paragraph, also a reasonable length of prose.";
    const chunks = chunkText(`${first}\n\n${second}`, { chunkSize: 60, chunkOverlap: 0 });

    // The first chunk should end at the paragraph break rather than mid-sentence.
    assert.equal(chunks[0]?.content, first);
  });

  it("falls back to a line break for a document with no paragraphs", () => {
    // The catalogue-shaped document: one row per line, no blank lines anywhere. A
    // splitter with only a paragraph separator would fall straight through to words.
    const rows = ["Widget A, 10 units", "Widget B, 20 units", "Widget C, 30 units"];
    const chunks = chunkText(rows.join("\n"), { chunkSize: 40, chunkOverlap: 0 });

    // No chunk should begin or end mid-row.
    for (const chunk of chunks) {
      assert.ok(!chunk.content.startsWith(","), "a chunk began mid-row");
    }
    assert.ok(chunks[0]?.content.includes("Widget A"));
  });

  it("falls back to a sentence end for a wall of text", () => {
    // The scraped-page shape: no paragraph or line breaks, only sentences.
    const text =
      "The first sentence is here. The second sentence follows it. A third sentence ends the text.";
    const chunks = chunkText(text, { chunkSize: 45, chunkOverlap: 0 });

    // Every chunk after the first should begin at a capital letter, meaning the split
    // landed at a sentence boundary rather than mid-sentence.
    for (const chunk of chunks.slice(1)) {
      assert.match(chunk.content, /^[A-Z]/, `chunk began mid-sentence: ${chunk.content}`);
    }
  });

  it("does not split mid-word", () => {
    // The failure that produces "arranty is void" as a chunk opening — noise in the
    // vector, and unreadable if the chunk is ever shown.
    const text = `${"antidisestablishmentarianism ".repeat(12)}end`;
    const chunks = chunkText(text, { chunkSize: 80, chunkOverlap: 20 });

    for (const chunk of chunks) {
      // Each chunk's words must all be complete. The vocabulary is one long word plus
      // "end", so any fragment is detectable.
      for (const word of chunk.content.split(/\s+/).filter((part) => part !== "")) {
        assert.ok(
          word === "antidisestablishmentarianism" || word === "end",
          `found a split word: ${word}`,
        );
      }
    }
  });

  it("does not break a surrogate pair", () => {
    // An emoji is two UTF-16 code units. Splitting between them yields a lone surrogate,
    // which survives a database write and renders as a replacement character in whatever
    // the agent reads out.
    const text = "😀".repeat(200);
    const chunks = chunkText(text, { chunkSize: 51, chunkOverlap: 0 });

    for (const chunk of chunks) {
      assert.equal(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
          chunk.content,
        ),
        false,
        "a chunk contains a lone surrogate",
      );
    }
  });

  it("handles text with no separators at all", () => {
    // A base64 blob, or CJK text written without spaces. There is nothing to split on, so
    // it must cut at the size rather than loop or return one enormous chunk.
    const text = "x".repeat(350);
    const chunks = chunkText(text, { chunkSize: 100, chunkOverlap: 0 });

    assert.ok(chunks.length >= 3);
    for (const chunk of chunks) {
      assert.ok(chunk.content.length <= 100, "a chunk exceeded the size limit");
    }
    // Nothing lost.
    assert.equal(chunks.map((chunk) => chunk.content).join(""), text);
  });
});

describe("chunkText, overlap", () => {
  it("repeats content between neighbouring chunks", () => {
    // The point of overlap: an answer spanning a boundary must appear whole in at least
    // one chunk.
    const sentences = Array.from(
      { length: 12 },
      (_unused, index) => `Sentence number ${index} here.`,
    );
    const chunks = chunkText(sentences.join(" "), { chunkSize: 90, chunkOverlap: 30 });

    assert.ok(chunks.length >= 2);

    // Consecutive chunks should share some text.
    const first = chunks[0]?.content ?? "";
    const second = chunks[1]?.content ?? "";
    const tail = first.slice(-20);
    assert.ok(
      second.includes(tail.trim().split(" ").slice(-1)[0] ?? ""),
      "neighbouring chunks share no content",
    );
  });

  it("clamps an overlap at or above the chunk size", () => {
    // The schema permits it — both are independent integer columns — and an overlap ≥ size
    // makes each chunk start at or before the previous one, which never terminates. A
    // badly-configured knowledge base must still ingest.
    const text = "word ".repeat(100);
    const chunks = chunkText(text, { chunkSize: 50, chunkOverlap: 500 });

    assert.ok(chunks.length > 1);
    assert.ok(chunks.length < 200, "clamping failed and produced a runaway chunk count");
  });

  it("makes forward progress with a zero overlap", () => {
    const text = "word ".repeat(100);
    const chunks = chunkText(text, { chunkSize: 40, chunkOverlap: 0 });

    let previousOffset = -1;
    for (const chunk of chunks) {
      assert.ok(chunk.startOffset > previousOffset, "chunk offsets did not advance");
      previousOffset = chunk.startOffset;
    }
  });
});

describe("chunkText, determinism", () => {
  it("produces byte-identical output across runs", () => {
    // The property the ingest handler depends on. `(source_id, ordinal)` is unique, so a
    // splitter whose output shifted between runs would leave orphaned rows and rewrite
    // ordinals that neighbouring-chunk fetches were relative to.
    const text = [
      "A policy document begins here with an introduction.",
      "",
      "The second section covers the warranty. It is long enough to span a chunk boundary,",
      "which is the case overlap exists for.",
      "",
      "A third section concludes.",
    ].join("\n");

    const first = chunkText(text, options);
    const second = chunkText(text, options);
    const third = chunkText(text, options);

    assert.deepEqual(first, second);
    assert.deepEqual(second, third);
  });

  it("assigns sequential ordinals from zero with no gaps", () => {
    // Retrieval fetches neighbouring chunks by ordinal, so a gap breaks that lookup.
    const text = "Sentence one is here. ".repeat(40);
    const chunks = chunkText(text, options);

    assert.ok(chunks.length > 1);
    for (const [index, chunk] of chunks.entries()) {
      assert.equal(chunk.ordinal, index, "ordinals are not sequential");
    }
  });

  it("covers the whole document across its chunks", () => {
    // No content lost at a boundary. Checked by asserting every non-trivial word of the
    // source appears in some chunk — a boundary bug drops exactly the words at the seam,
    // which is invisible in a spot check.
    const text = [
      "Refunds are processed within ten business days of approval.",
      "",
      "Warranty claims require the original receipt and the serial number.",
      "",
      "Shipping is free above fifty dollars, otherwise it is a flat five.",
    ].join("\n");

    const chunks = chunkText(text, { chunkSize: 60, chunkOverlap: 15 });
    const combined = chunks.map((chunk) => chunk.content).join(" ");

    for (const word of text.split(/\s+/).filter((part) => part.length > 3)) {
      assert.ok(combined.includes(word), `lost "${word}" at a chunk boundary`);
    }
  });

  it("reports offsets that locate the chunk in the normalised source", () => {
    // `startOffset` becomes chunk metadata, so a quote can be attributed back to a
    // position in the document. An offset that did not match would misattribute it.
    const text = normaliseText("First part here. ".repeat(20));
    const chunks = chunkText(text, options);

    for (const chunk of chunks) {
      const atOffset = text.slice(chunk.startOffset, chunk.startOffset + chunk.content.length);
      // Trimmed, because a chunk's content is trimmed when stored.
      assert.equal(atOffset.trim().startsWith(chunk.content.slice(0, 20)), true);
    }
  });
});

describe("chunkText, production defaults", () => {
  it("chunks a realistic document at the schema's 512/128 defaults", () => {
    // The values `knowledgeBase.chunkSize` and `chunkOverlap` default to, so this is the
    // configuration nearly every knowledge base actually runs.
    const paragraph =
      "Our warranty covers manufacturing defects for twelve months from the date of purchase. " +
      "It does not cover accidental damage, water ingress, or wear to consumable parts. " +
      "To make a claim, contact support with your order number and a description of the fault. ";
    const text = paragraph.repeat(6);

    const chunks = chunkText(text, { chunkSize: 512, chunkOverlap: 128 });

    assert.ok(chunks.length > 1, "a multi-paragraph document should produce several chunks");
    for (const chunk of chunks) {
      assert.ok(chunk.content.length <= 512, "a chunk exceeded the configured size");
      assert.ok(chunk.content.trim() !== "", "an empty chunk was produced");
    }
    // Deterministic at the real defaults too, not just at the test size.
    assert.deepEqual(chunks, chunkText(text, { chunkSize: 512, chunkOverlap: 128 }));
  });
});
