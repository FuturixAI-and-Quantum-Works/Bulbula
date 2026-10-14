import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { candidateRoute, isSameWebhook, numberProblems, routeFromWebhook } from "./number-routing";

const expected = "https://engine.example.com/webhook/twilio/incoming";

describe("candidateRoute", () => {
  it("reports a number a SIP trunk owns as on the trunk, whatever its webhook", () => {
    assert.equal(candidateRoute({ onTrunk: true, inboundUrl: expected }, expected), "trunk");
  });

  it("reports a number with no webhook as routed nowhere", () => {
    assert.equal(candidateRoute({ onTrunk: false, inboundUrl: null }, expected), "none");
  });

  it("recognises this engine's webhook", () => {
    assert.equal(
      candidateRoute({ onTrunk: false, inboundUrl: `${expected}/` }, expected),
      "engine",
    );
  });

  it("reports any other webhook as elsewhere", () => {
    assert.equal(
      candidateRoute(
        { onTrunk: false, inboundUrl: "https://demo.twilio.com/welcome/voice/" },
        expected,
      ),
      "elsewhere",
    );
  });
});

describe("isSameWebhook", () => {
  it("matches the URL the engine expects, ignoring a trailing slash and host case", () => {
    assert.equal(isSameWebhook(expected, expected), true);
    assert.equal(
      isSameWebhook("https://Engine.Example.com/webhook/twilio/incoming/", expected),
      true,
    );
  });

  it("rejects another host, another path, another scheme, or nothing", () => {
    assert.equal(
      isSameWebhook("https://old-tunnel.example.com/webhook/twilio/incoming", expected),
      false,
    );
    assert.equal(
      isSameWebhook("https://engine.example.com/webhook/plivo/incoming", expected),
      false,
    );
    assert.equal(
      isSameWebhook("http://engine.example.com/webhook/twilio/incoming", expected),
      false,
    );
    assert.equal(isSameWebhook(null, expected), false);
    assert.equal(isSameWebhook("", expected), false);
    assert.equal(isSameWebhook("not a url", expected), false);
  });
});

describe("routeFromWebhook", () => {
  it("names the other URL when the carrier sends calls elsewhere", () => {
    assert.deepEqual(routeFromWebhook("https://demo.twilio.com/welcome/voice/", expected), {
      kind: "elsewhere",
      url: "https://demo.twilio.com/welcome/voice/",
    });
    assert.deepEqual(routeFromWebhook(expected, expected), { kind: "engine" });
  });
});

describe("numberProblems", () => {
  const routed = { kind: "engine" } as const;

  it("flags a voice number with no agent", () => {
    assert.deepEqual(numberProblems({ voiceEnabled: true, inboundAgentId: null, route: routed }), [
      "no_agent",
    ]);
  });

  it("flags a webhook pointed elsewhere even when an agent is attached", () => {
    assert.deepEqual(
      numberProblems({
        voiceEnabled: true,
        inboundAgentId: "agent",
        route: { kind: "elsewhere", url: null },
      }),
      ["not_routed"],
    );
  });

  it("flags a number whose routing a SIP trunk owns as not routed", () => {
    assert.deepEqual(
      numberProblems({ voiceEnabled: true, inboundAgentId: "agent", route: { kind: "trunk" } }),
      ["not_routed"],
    );
  });

  it("puts a number gone from the carrier first", () => {
    assert.deepEqual(
      numberProblems({ voiceEnabled: true, inboundAgentId: null, route: { kind: "missing" } }),
      ["missing", "no_agent"],
    );
  });

  it("does not warn about a carrier it cannot check", () => {
    assert.deepEqual(
      numberProblems({
        voiceEnabled: true,
        inboundAgentId: "agent",
        route: { kind: "unchecked", reason: "manual" },
      }),
      [],
    );
  });
});
