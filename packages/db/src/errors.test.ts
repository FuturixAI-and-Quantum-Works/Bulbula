import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isUniqueViolation } from "./errors";

/**
 * Tests for the unique-violation detector.
 *
 * The wrapped case is the one that matters: Drizzle 0.45 throws a `DrizzleQueryError`
 * whose `cause` is the `pg` error, so a detector that reads only the top-level error never
 * sees the code, and a duplicate agent name surfaced as a server error.
 */

function driverError(code: string, constraint: string): Error {
  return Object.assign(new Error("duplicate key"), { code, constraint });
}

function wrapped(cause: Error): Error {
  return new Error("Failed query: insert into ...", { cause });
}

describe("isUniqueViolation", () => {
  it("finds the driver error under Drizzle's wrapper", () => {
    assert.equal(
      isUniqueViolation(wrapped(driverError("23505", "agent_workspace_name_key"))),
      true,
    );
  });

  it("matches a wrapped violation on the named index", () => {
    const error = wrapped(driverError("23505", "agent_workspace_name_key"));
    assert.equal(isUniqueViolation(error, "agent_workspace_name_key"), true);
  });

  it("ignores a violation on another index", () => {
    const error = wrapped(driverError("23505", "phone_number_e164_active_key"));
    assert.equal(isUniqueViolation(error, "agent_workspace_name_key"), false);
  });

  it("matches a top-level driver error", () => {
    assert.equal(isUniqueViolation(driverError("23505", "agent_workspace_name_key")), true);
  });

  it("ignores other error codes", () => {
    assert.equal(
      isUniqueViolation(wrapped(driverError("23503", "agent_workspace_name_key"))),
      false,
    );
  });

  it("ignores a value that is not an Error", () => {
    assert.equal(isUniqueViolation("boom"), false);
  });
});
