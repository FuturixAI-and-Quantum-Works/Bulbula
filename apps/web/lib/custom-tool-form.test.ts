import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { httpToolSchema } from "@voxai/core";
import {
  draftFromTool,
  emptyCustomToolDraft,
  parseCustomToolDraft,
  type CustomToolDraft,
} from "./custom-tool-form";

/** The custom tool form's conversion to a tool definition, and back. */

const booking: CustomToolDraft = {
  ...emptyCustomToolDraft,
  name: "book_appointment",
  description: "Books a demo once the caller has agreed to one and given a date and email.",
  method: "POST",
  url: "https://api.example.com/calendars/{calendar_id}/bookings",
  parameters: [
    { name: "calendar_id", type: "string", description: "Which calendar", required: true },
    { name: "date", type: "string", description: "YYYY-MM-DD", required: true },
    { name: "party_size", type: "number", description: "How many people", required: false },
  ],
  headers: [{ name: "X-Account", value: "acme" }],
  timeoutSeconds: 6,
  secretValue: "Bearer sk-live-123",
};

describe("parseCustomToolDraft", () => {
  it("turns the details into a parameter schema and sends them as a JSON body", () => {
    const parsed = parseCustomToolDraft(booking, false);
    assert.ok(parsed.ok);
    const { input, secret } = parsed.value;
    assert.deepEqual(input.parameters, {
      type: "object",
      properties: {
        calendar_id: { type: "string", description: "Which calendar" },
        date: { type: "string", description: "YYYY-MM-DD" },
        party_size: { type: "number", description: "How many people" },
      },
      required: ["calendar_id", "date"],
      additionalProperties: false,
    });
    assert.equal(input.http.argumentsIn, "body");
    assert.equal(input.http.timeoutMs, 6000);
    assert.deepEqual(input.http.headers, { "X-Account": "acme" });
    assert.deepEqual(secret, { headerName: "Authorization", value: "Bearer sk-live-123" });
    // The secret never enters the definition.
    assert.ok(!JSON.stringify(input).includes("sk-live"));
    assert.ok(
      httpToolSchema.safeParse({
        ...input,
        id: "11111111-1111-4111-8111-111111111111",
        workspaceId: "22222222-2222-4222-8222-222222222222",
        createdAt: new Date(),
        updatedAt: new Date(),
      }).success,
      "the result is a valid stored tool",
    );
  });

  it("sends a GET's details in the query", () => {
    const parsed = parseCustomToolDraft({ ...booking, method: "GET" }, false);
    assert.equal(parsed.ok && parsed.value.input.http.argumentsIn, "query");
  });

  it("keeps a stored secret when an edit leaves it empty, and has none for a new tool", () => {
    const edit = parseCustomToolDraft({ ...booking, secretValue: "" }, true);
    assert.equal(edit.ok && edit.value.secret, "keep");
    const fresh = parseCustomToolDraft({ ...booking, secretValue: "" }, false);
    assert.equal(fresh.ok && fresh.value.secret, null);
  });

  it("refuses a URL placeholder that no detail fills, and duplicate details", () => {
    const unknown = parseCustomToolDraft({ ...booking, url: "https://x.example/{missing}" }, false);
    assert.match(
      unknown.ok ? "" : (unknown.fieldErrors["url"] ?? ""),
      /no detail is called missing/,
    );

    const twice = parseCustomToolDraft(
      {
        ...booking,
        url: "https://x.example/bookings",
        parameters: [
          { name: "date", type: "string", description: "YYYY-MM-DD", required: true },
          { name: "date", type: "string", description: "Again", required: true },
        ],
      },
      false,
    );
    assert.match(twice.ok ? "" : (twice.fieldErrors["parameters"] ?? ""), /both called date/);
  });

  it("puts each field's error at its path", () => {
    const parsed = parseCustomToolDraft(
      {
        ...booking,
        name: "book appointment",
        parameters: [{ name: "date", type: "string", description: "", required: true }],
        url: "https://api.example.com/bookings",
      },
      false,
    );
    assert.ok(!parsed.ok);
    assert.ok(parsed.fieldErrors["name"] !== undefined);
    assert.ok(parsed.fieldErrors["parameters.0.description"] !== undefined);
  });
});

describe("draftFromTool", () => {
  it("round-trips a saved tool back into the form, without its secret", () => {
    const parsed = parseCustomToolDraft(booking, false);
    assert.ok(parsed.ok);
    const stored = httpToolSchema.parse({
      ...parsed.value.input,
      id: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    assert.deepEqual(draftFromTool(stored, "Authorization"), { ...booking, secretValue: "" });
  });
});
