import assert from "node:assert/strict";
import { test } from "node:test";
import { callDirections, callStatuses, terminalCallStatuses, type CallStatus } from "@voxai/core";
import { initialStatus, nextStatus, openCallStatuses, type CallEvent } from "./call-transitions.js";

/** The outcomes a session reports: every `stop(...)` in session.ts. */
const sessionEndStatuses: readonly CallStatus[] = ["completed", "failed", "disconnected"];

/** One of every event the record accepts, with every payload it can carry. */
const everyEvent: readonly CallEvent[] = [
  ...callDirections.map((direction): CallEvent => ({ kind: "media_connected", direction })),
  { kind: "carrier_accepted" },
  ...callStatuses.map((status): CallEvent => ({ kind: "carrier_reported", status })),
  { kind: "web_abandoned" },
  { kind: "failed_before_session" },
  ...sessionEndStatuses.map((status): CallEvent => ({ kind: "session_ended", status })),
];

test("a terminal status accepts no event", () => {
  for (const status of terminalCallStatuses) {
    for (const event of everyEvent) {
      assert.equal(nextStatus(status, event), null, `${status} on ${JSON.stringify(event)}`);
    }
  }
});

test("a browser call's media connecting starts it only from queued", () => {
  const event: CallEvent = { kind: "media_connected", direction: "web" };
  assert.equal(nextStatus("queued", event), "in_progress");
  for (const status of openCallStatuses.filter((open) => open !== "queued")) {
    assert.equal(nextStatus(status, event), null, status);
  }
});

test("a carrier call's media connecting changes no status", () => {
  for (const direction of ["inbound", "outbound"] as const) {
    for (const status of callStatuses) {
      assert.equal(nextStatus(status, { kind: "media_connected", direction }), null);
    }
  }
});

test("a carrier accepting a call initiates it only from queued", () => {
  const event: CallEvent = { kind: "carrier_accepted" };
  assert.equal(nextStatus("queued", event), "initiated");
  assert.equal(nextStatus("ringing", event), null);
  assert.equal(nextStatus("in_progress", event), null);
});

test("a carrier's completed after its no-answer leaves the call unanswered", () => {
  let status: CallStatus = "initiated";
  status = nextStatus(status, { kind: "carrier_reported", status: "no_answer" }) ?? status;
  assert.equal(status, "no_answer");
  assert.equal(nextStatus(status, { kind: "carrier_reported", status: "completed" }), null);
});

test("an abandoned browser call is cancelled only while still queued", () => {
  const event: CallEvent = { kind: "web_abandoned" };
  assert.equal(nextStatus("queued", event), "canceled");
  assert.equal(nextStatus("in_progress", event), null);
});

test("a call that fails before its session is failed from any open status", () => {
  for (const status of ["queued", "initiated", "in_progress"] as const) {
    assert.equal(nextStatus(status, { kind: "failed_before_session" }), "failed", status);
  }
});

test("a session's outcome is written only on a call not already finished", () => {
  const event: CallEvent = { kind: "session_ended", status: "disconnected" };
  assert.equal(nextStatus("in_progress", event), "disconnected");
  assert.equal(nextStatus("completed", event), null);
});

test("an inbound call is inserted in progress, every other call queued", () => {
  assert.equal(initialStatus("inbound"), "in_progress");
  assert.equal(initialStatus("outbound"), "queued");
  assert.equal(initialStatus("web"), "queued");
});

test("the open statuses are every status a call can still leave", () => {
  assert.deepEqual(
    [...openCallStatuses],
    ["scheduled", "queued", "initiated", "ringing", "in_progress"],
  );
});
