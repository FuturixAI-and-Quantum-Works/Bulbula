import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyRoutes } from "./number-route-check";

const expectedUrl = "https://engine.example.com/webhook/twilio/incoming";

const rows = [
  { id: "row-engine", e164: "+14155550100", providerNumberId: "PN1" },
  { id: "row-elsewhere", e164: "+14155550101", providerNumberId: "PN2" },
  { id: "row-by-number", e164: "+14155550102", providerNumberId: "stale-order-id" },
  { id: "row-missing", e164: "+14155550199", providerNumberId: "PN9" },
  { id: "row-trunk", e164: "+14155550104", providerNumberId: "PN4" },
];

describe("classifyRoutes", () => {
  it("classifies each row against the carrier's list", () => {
    const routes = classifyRoutes(rows, {
      kind: "listed",
      expectedUrl,
      numbers: [
        {
          phoneNumber: "+14155550100",
          providerNumberId: "PN1",
          inboundUrl: `${expectedUrl}/`,
          onTrunk: false,
        },
        { phoneNumber: "+14155550101", providerNumberId: "PN2", inboundUrl: null, onTrunk: false },
        {
          phoneNumber: "+14155550102",
          providerNumberId: "PN3",
          inboundUrl: expectedUrl,
          onTrunk: false,
        },
        { phoneNumber: "+14155550104", providerNumberId: "PN4", inboundUrl: null, onTrunk: true },
      ],
    });

    assert.deepEqual(Object.fromEntries(routes), {
      "row-engine": { kind: "engine" },
      "row-elsewhere": { kind: "elsewhere", url: null },
      "row-by-number": { kind: "engine" },
      "row-missing": { kind: "missing" },
      "row-trunk": { kind: "trunk" },
    });
  });

  it("marks every row unchecked, with the carrier's message, when it could not be asked", () => {
    const routes = classifyRoutes(rows.slice(0, 2), {
      kind: "unchecked",
      reason: "unreachable",
      message: "twilio did not respond within 6000ms.",
    });

    assert.deepEqual(Object.fromEntries(routes), {
      "row-engine": {
        kind: "unchecked",
        reason: "unreachable",
        message: "twilio did not respond within 6000ms.",
      },
      "row-elsewhere": {
        kind: "unchecked",
        reason: "unreachable",
        message: "twilio did not respond within 6000ms.",
      },
    });
  });

  it("leaves the message off a manual carrier", () => {
    const routes = classifyRoutes(rows.slice(0, 1), { kind: "unchecked", reason: "manual" });
    assert.deepEqual(routes.get("row-engine"), { kind: "unchecked", reason: "manual" });
  });
});
