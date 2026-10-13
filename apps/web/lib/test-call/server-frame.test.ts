import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseServerFrame } from "./server-frame";

describe("parseServerFrame", () => {
  it("reads every kind of frame the engine sends", () => {
    assert.equal(parseServerFrame('{"event":"media","media":{"payload":"AAA="}}')?.event, "media");
    assert.equal(parseServerFrame('{"event":"clear"}')?.event, "clear");
    assert.equal(parseServerFrame('{"event":"mark","mark":{"name":"m1"}}')?.event, "mark");
    assert.equal(parseServerFrame('{"event":"user_speech","text":"hi"}')?.event, "user_speech");
    assert.equal(
      parseServerFrame(
        '{"event":"ended","ended":{"status":"completed","hangupReason":"agent_completed"}}',
      )?.event,
      "ended",
    );
  });

  it("drops text that is not a frame in the contract", () => {
    assert.equal(parseServerFrame("not json"), undefined);
    assert.equal(parseServerFrame('{"event":"something_new"}'), undefined);
    assert.equal(parseServerFrame('{"event":"mark"}'), undefined);
  });
});
