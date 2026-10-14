import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasRole } from "./action-access";

describe("hasRole", () => {
  it("lets a member through member actions only", () => {
    assert.equal(hasRole("member", "member"), true);
    assert.equal(hasRole("member", "admin"), false);
    assert.equal(hasRole("member", "owner"), false);
  });

  it("lets an admin through admin actions but not owner ones", () => {
    assert.equal(hasRole("admin", "member"), true);
    assert.equal(hasRole("admin", "admin"), true);
    assert.equal(hasRole("admin", "owner"), false);
  });

  it("lets an owner through everything", () => {
    assert.equal(hasRole("owner", "member"), true);
    assert.equal(hasRole("owner", "admin"), true);
    assert.equal(hasRole("owner", "owner"), true);
  });
});
