import assert from "node:assert/strict";
import { test } from "node:test";
import { transferConfigSchema } from "./tool";

test("a transfer number must be in full international format", () => {
  assert.equal(transferConfigSchema.safeParse({ destination: "+919876543210" }).success, true);
  assert.equal(transferConfigSchema.safeParse({ destination: " +14155550199 " }).success, true);
  // Without a country code the carrier would dial somewhere else, or nowhere.
  assert.equal(transferConfigSchema.safeParse({ destination: "9876543210" }).success, false);
  assert.equal(transferConfigSchema.safeParse({ destination: "+91 98765 43210" }).success, false);
  assert.equal(transferConfigSchema.safeParse({ destination: "" }).success, false);
});

test("a transfer rings until answered unless told otherwise", () => {
  const parsed = transferConfigSchema.parse({ destination: "+919876543210" });
  assert.equal(parsed.mode, "warm");
});
