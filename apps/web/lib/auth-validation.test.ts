import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emailProblem,
  newPasswordProblem,
  nameProblem,
  signInPasswordProblem,
} from "./auth-validation";

describe("emailProblem", () => {
  it("accepts an address, trimmed", () => {
    assert.equal(emailProblem("  sam@example.com "), undefined);
  });
  it("asks for an address when empty and rejects a malformed one", () => {
    assert.equal(emailProblem("   "), "Enter your email address.");
    assert.equal(emailProblem("sam@"), "That does not look like an email address.");
  });
});

describe("newPasswordProblem", () => {
  it("requires the server's minimum length and says how far off the value is", () => {
    assert.equal(newPasswordProblem("short"), "Use at least 10 characters. This one has 5.");
    assert.equal(newPasswordProblem("exactly-10!"), undefined);
    assert.equal(newPasswordProblem(""), "Choose a password.");
  });
});

describe("signInPasswordProblem and nameProblem", () => {
  it("only require that something was typed", () => {
    assert.equal(signInPasswordProblem(""), "Enter your password.");
    assert.equal(signInPasswordProblem("x"), undefined);
    assert.equal(nameProblem("  "), "Enter your name.");
    assert.equal(nameProblem("Sam"), undefined);
  });
});
