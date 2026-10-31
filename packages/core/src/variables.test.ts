import assert from "node:assert/strict";
import { test } from "node:test";
import { fillVariables } from "./variables";

test("fills variables in a prompt", () => {
  assert.equal(
    fillVariables("Hello {firstName}, calling about order {orderId}.", {
      firstName: "Priya",
      orderId: "A-1234",
    }),
    "Hello Priya, calling about order A-1234.",
  );
});

test("an unknown variable is left standing rather than blanked", () => {
  // "Hello {firstName}" is obviously broken to whoever hears it; "Hello " sounds like a bug
  // we chose not to notice.
  assert.equal(fillVariables("Hello {firstName}.", {}), "Hello {firstName}.");
});

test("a placeholder named like an Object method is left standing", () => {
  assert.equal(
    fillVariables("{constructor} {toString}", { name: "Priya" }),
    "{constructor} {toString}",
  );
});

test("a variable's value cannot introduce another placeholder", () => {
  // Single-pass, same as the tool templater: a campaign CSV must not be able to reach a
  // variable it was not given.
  assert.equal(
    fillVariables("Note: {note}", { note: "{secret}", secret: "leaked" }),
    "Note: {secret}",
  );
});
