import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { actionError, fieldErrorsFrom, firstIssue } from "./action-result";

/** The issues of a failed parse by a real schema, so the tests use Zod's own paths. */
function issuesOf<Output>(parsed: z.ZodSafeParseResult<Output>): readonly z.core.$ZodIssue[] {
  assert.equal(parsed.success, false);
  return parsed.error?.issues ?? [];
}

describe("fieldErrorsFrom", () => {
  it("keeps the first issue per path", () => {
    const schema = z.object({
      name: z
        .string()
        .min(3, "Too short.")
        .regex(/^[a-z]+$/, "Lowercase only."),
      config: z.object({ voiceId: z.string().min(1, "Pick a voice.") }),
    });
    const errors = fieldErrorsFrom(
      issuesOf(schema.safeParse({ name: "A", config: { voiceId: "" } })),
    );
    assert.deepEqual(errors, { name: "Too short.", "config.voiceId": "Pick a voice." });
  });
});

describe("firstIssue", () => {
  it("prefixes the dotted path when asked", () => {
    const schema = z.object({
      contacts: z.array(z.object({ toNumber: z.string().min(1, "Enter a number.") })),
    });
    const contacts = Array.from({ length: 413 }, (_, index) => ({
      toNumber: index === 412 ? "" : "+14155550100",
    }));
    const issue = firstIssue(issuesOf(schema.safeParse({ contacts })), {
      fallback: "Those campaign settings could not be used.",
      withPath: true,
    });
    assert.equal(issue.message, "contacts.412.toNumber: Enter a number.");
  });

  it("falls back when there is no issue", () => {
    const issue = firstIssue([], { fallback: "Check the settings.", withPath: true });
    assert.equal(issue.message, "Check the settings.");
    assert.equal(issue.field, undefined);
  });

  it("names the field only when the form lists it", () => {
    const schema = z.object({ name: z.string().min(1, "Enter a name."), slug: z.string() });
    const issues = issuesOf(schema.safeParse({ name: "", slug: "ok" }));

    const listed = firstIssue(issues, { fallback: "Check the values.", fields: ["name", "slug"] });
    assert.deepEqual(listed, { message: "Enter a name.", field: "name" });

    const unlisted = firstIssue(issues, { fallback: "Check the values.", fields: ["slug"] });
    assert.deepEqual(unlisted, { message: "Enter a name.", field: undefined });
  });
});

describe("actionError", () => {
  it("leaves field absent when there is none", () => {
    const result = actionError("Only an owner or admin can change this.");
    assert.equal("field" in result, false);
    assert.deepEqual(result, {
      status: "error",
      message: "Only an owner or admin can change this.",
    });
  });

  it("attaches a field when there is one", () => {
    assert.deepEqual(actionError("Taken.", "slug"), {
      status: "error",
      message: "Taken.",
      field: "slug",
    });
  });
});
