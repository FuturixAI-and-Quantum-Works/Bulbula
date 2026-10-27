import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  finishGoogleCalendarSignIn,
  parseGoogleCalendarOutcome,
  serializeGoogleCalendarOutcome,
} from "./google-calendar-sign-in";

/**
 * The checks that stop a Google callback connecting a calendar to the wrong workspace.
 * Each refusal happens before any request to Google or the database, so none needs either.
 */

const flow = JSON.stringify({ state: "state-1", verifier: "verifier-1", workspaceId: "ws-1" });

describe("finishing a Google Calendar sign-in", () => {
  it("refuses a callback this browser did not start", async () => {
    const finished = await finishGoogleCalendarSignIn({
      workspaceId: "ws-1",
      flowCookie: undefined,
      state: "state-1",
      code: "code-1",
    });
    assert.match(finished.ok ? "" : finished.error.message, /expired or was started somewhere else/);
  });

  it("refuses a state that is not the one it sent", async () => {
    const finished = await finishGoogleCalendarSignIn({
      workspaceId: "ws-1",
      flowCookie: flow,
      state: "state-2",
      code: "code-1",
    });
    assert.equal(finished.ok, false);
  });

  it("refuses a sign-in started for another workspace", async () => {
    const finished = await finishGoogleCalendarSignIn({
      workspaceId: "ws-2",
      flowCookie: flow,
      state: "state-1",
      code: "code-1",
    });
    assert.equal(finished.ok, false);
  });

  it("refuses a cookie that is not one it wrote", async () => {
    const finished = await finishGoogleCalendarSignIn({
      workspaceId: "ws-1",
      flowCookie: "{not json",
      state: "state-1",
      code: "code-1",
    });
    assert.equal(finished.ok, false);
  });
});

describe("the sign-in outcome cookie", () => {
  it("round-trips, and anything else reads as no outcome", () => {
    const outcome = { ok: true, account: "clinic@example.com" } as const;
    assert.deepEqual(
      parseGoogleCalendarOutcome(serializeGoogleCalendarOutcome(outcome)),
      outcome,
    );
    assert.equal(parseGoogleCalendarOutcome('{"ok":true}'), null);
    assert.equal(parseGoogleCalendarOutcome("nonsense"), null);
    assert.equal(parseGoogleCalendarOutcome(undefined), null);
  });
});
