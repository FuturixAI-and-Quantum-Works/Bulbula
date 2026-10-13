import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { afterSignUpPath, prefillEmail, safeNextPath } from "./next-path";

describe("prefillEmail", () => {
  it("passes a single value through and ignores a missing or repeated one", () => {
    assert.equal(prefillEmail("sam@example.com"), "sam@example.com");
    assert.equal(prefillEmail(undefined), "");
    assert.equal(prefillEmail(["a@x.com", "b@x.com"]), "");
  });
});

describe("afterSignUpPath", () => {
  it("sends a new account to onboarding, carrying where it was heading", () => {
    assert.equal(afterSignUpPath("/agents/1"), "/onboarding?next=%2Fagents%2F1");
  });

  it("sends an invitee straight to the invitation instead of making a second workspace", () => {
    assert.equal(afterSignUpPath("/accept-invitation/abc"), "/accept-invitation/abc");
  });
});

describe("safeNextPath", () => {
  it("rejects protocol-relative and absolute destinations", () => {
    assert.equal(safeNextPath("//evil.example"), "/overview");
    assert.equal(safeNextPath("https://evil.example"), "/overview");
    assert.equal(safeNextPath("/settings/workspace"), "/settings/workspace");
  });
});
