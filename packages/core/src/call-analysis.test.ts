import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coerceCollectedValue, parseAnalysisReply } from "./call-analysis";
import { campaignBriefSchema, collectFieldSchema, type CollectField } from "./campaign";

function field(type: CollectField["type"], options: string[] = []): CollectField {
  return collectFieldSchema.parse({ key: "value", label: "Value", type, options });
}

describe("coerceCollectedValue", () => {
  it("reads amounts the way people write them", () => {
    assert.equal(coerceCollectedValue(field("amount"), "₹45,000"), 45_000);
    assert.equal(coerceCollectedValue(field("amount"), "Rs. 1200.50"), 1200.5);
    assert.equal(coerceCollectedValue(field("number"), 7), 7);
    assert.equal(coerceCollectedValue(field("number"), "about seven"), null);
  });

  it("refuses a date that is not on the calendar, or not in ISO form", () => {
    assert.equal(coerceCollectedValue(field("date"), "2026-11-05"), "2026-11-05");
    assert.equal(coerceCollectedValue(field("date"), "2026-02-30"), null);
    assert.equal(coerceCollectedValue(field("date"), "next Friday"), null);
  });

  it("reads yes and no in English and Hindi", () => {
    assert.equal(coerceCollectedValue(field("yes_no"), true), true);
    assert.equal(coerceCollectedValue(field("yes_no"), "हाँ"), true);
    assert.equal(coerceCollectedValue(field("yes_no"), "no"), false);
    assert.equal(coerceCollectedValue(field("yes_no"), "maybe"), null);
  });

  it("keeps a choice only when it is one of the options, in their spelling", () => {
    const mode = field("choice", ["UPI", "Card"]);
    assert.equal(coerceCollectedValue(mode, "upi"), "UPI");
    assert.equal(coerceCollectedValue(mode, "Cash"), null);
  });

  it("normalises times, phones and emails, and refuses what is not one", () => {
    assert.equal(coerceCollectedValue(field("time"), "9:05"), "09:05");
    assert.equal(coerceCollectedValue(field("time"), "25:00"), null);
    assert.equal(coerceCollectedValue(field("phone"), "+91 91234 56789"), "+919123456789");
    assert.equal(coerceCollectedValue(field("phone"), "123"), null);
    assert.equal(coerceCollectedValue(field("email"), " Ravi@Example.COM "), "ravi@example.com");
    assert.equal(coerceCollectedValue(field("email"), "ravi at example"), null);
  });

  it("treats a missing or null answer as not established", () => {
    assert.equal(coerceCollectedValue(field("text"), undefined), null);
    assert.equal(coerceCollectedValue(field("text"), null), null);
    assert.equal(coerceCollectedValue(field("text"), "  "), null);
  });
});

describe("parseAnalysisReply", () => {
  const brief = campaignBriefSchema.parse({
    goal: "Agree a payment date.",
    fields: [
      { key: "promised_to_pay", label: "Promised", type: "yes_no" },
      { key: "payment_date", label: "Date", type: "date" },
    ],
    outcomes: [
      { key: "promised", label: "Promised to pay", isSuccess: true },
      { key: "dispute", label: "Disputes the debt" },
    ],
  });

  it("reads JSON wrapped in a code fence, keeping only valid values", () => {
    const reply =
      'Here you go:\n```json\n{"data": {"promised_to_pay": "yes", "payment_date": "Friday", "extra": 1}, "outcome": "promised", "summary": "Agreed to pay."}\n```';
    assert.deepEqual(parseAnalysisReply(reply, brief), {
      data: { promised_to_pay: true, payment_date: null },
      outcome: "promised",
      summary: "Agreed to pay.",
    });
  });

  it("drops an outcome the campaign never defined", () => {
    const reply = '{"data": {}, "outcome": "paid_in_full", "summary": ""}';
    assert.equal(parseAnalysisReply(reply, brief)?.outcome, null);
  });

  it("is null when there is no JSON object at all, so the job can try again", () => {
    assert.equal(parseAnalysisReply("Sorry, I cannot help with that.", brief), null);
  });
});

describe("campaignBriefSchema", () => {
  it("refuses a choice with fewer than two options, and duplicate keys", () => {
    assert.equal(
      campaignBriefSchema.safeParse({
        fields: [{ key: "mode", label: "Mode", type: "choice", options: ["UPI"] }],
      }).success,
      false,
    );
    assert.equal(
      campaignBriefSchema.safeParse({
        fields: [
          { key: "mode", label: "Mode", type: "text" },
          { key: "mode", label: "Mode again", type: "text" },
        ],
      }).success,
      false,
    );
  });
});
