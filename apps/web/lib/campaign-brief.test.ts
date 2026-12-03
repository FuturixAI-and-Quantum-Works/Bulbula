import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectFieldSchema, type CampaignOutcome } from "@voxai/core";
import {
  csvCell,
  formatCollectedValue,
  keyFromLabel,
  newField,
  relabelField,
  tallyOutcomes,
} from "./campaign-brief";

describe("keyFromLabel", () => {
  it("turns a label into a lowercase key", () => {
    assert.equal(keyFromLabel("Payment date", new Set(), "field"), "payment_date");
    assert.equal(keyFromLabel("  Rating (0–10)!", new Set(), "field"), "rating_0_10");
  });

  it("suffixes a key that is taken, and falls back for a label with no Latin letters", () => {
    assert.equal(keyFromLabel("Rating", new Set(["rating"]), "field"), "rating_2");
    assert.equal(keyFromLabel("भुगतान", new Set(), "field"), "field");
    assert.equal(keyFromLabel("2nd number", new Set(), "field"), "field_2nd_number");
  });

  it("produces keys the brief schema accepts", () => {
    for (const label of ["Payment date", "भुगतान", "2nd number", "x".repeat(200)]) {
      const key = keyFromLabel(label, new Set(), "field");
      assert.ok(
        collectFieldSchema.safeParse({ key, label: "L", type: "text" }).success,
        `key ${key} for ${label}`,
      );
    }
  });
});

describe("relabelField", () => {
  it("moves the key with the label, without colliding with another field", () => {
    const first = { ...newField([]), label: "Date", key: "date" };
    const second = newField([first]);
    const renamed = relabelField([first, second], 1, "Date");
    assert.equal(renamed[1]?.key, "date_2");
    assert.equal(renamed[0]?.key, "date");
  });
});

function field(type: "yes_no" | "amount" | "date" | "text") {
  return collectFieldSchema.parse({ key: "value", label: "Value", type });
}

describe("formatCollectedValue", () => {
  it("formats each type for reading, and leaves a missing value blank", () => {
    assert.equal(formatCollectedValue(field("yes_no"), true), "Yes");
    assert.equal(formatCollectedValue(field("amount"), 145000), "1,45,000");
    assert.equal(formatCollectedValue(field("date"), "2026-10-30"), "30 Oct 2026");
    assert.equal(formatCollectedValue(field("text"), null), "");
    assert.equal(formatCollectedValue(field("text"), undefined), "");
  });
});

describe("tallyOutcomes", () => {
  const outcomes: CampaignOutcome[] = [
    { key: "promised", label: "Promised to pay", description: "", isSuccess: true },
    { key: "dispute", label: "Disputes it", description: "", isSuccess: false },
  ];

  it("counts each outcome, keeps zeros, and rates success over analysed calls", () => {
    const tally = tallyOutcomes(outcomes, [
      { outcome: "promised", analyzed: true, total: 3 },
      { outcome: null, analyzed: true, total: 1 },
      { outcome: null, analyzed: false, total: 2 },
      { outcome: "retired_key", analyzed: true, total: 1 },
    ]);

    assert.deepEqual(
      tally.rows.map((row) => [row.key, row.total]),
      [
        ["promised", 3],
        ["dispute", 0],
      ],
    );
    assert.equal(tally.unsorted, 2);
    assert.equal(tally.pending, 2);
    assert.equal(tally.analyzed, 5);
    assert.equal(tally.successRate, 3 / 5);
  });

  it("has no success rate before any call is analysed", () => {
    assert.equal(tallyOutcomes(outcomes, []).successRate, null);
  });
});

describe("csvCell", () => {
  it("quotes commas and quotes, and defuses spreadsheet formulas", () => {
    assert.equal(csvCell("plain"), "plain");
    assert.equal(csvCell('said "yes", then no'), '"said ""yes"", then no"');
    assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
    assert.equal(csvCell("+919123456789"), "+919123456789");
    assert.equal(csvCell("-12.5"), "-12.5");
  });
});
