import assert from "node:assert/strict";
import { test } from "node:test";
import { providerKinds, providers } from "@voxai/core";
import { knowledgeStoreAdapters } from "./knowledge/registry";
import { llmAdapters, llmFor } from "./llm/registry";
import { webSearchAdapters } from "./search/registry";
import { calendarAdapters } from "./calendar/registry";
import { transcriberAdapters, transcriberFor } from "./stt/registry";
import { telephonyAdapters, telephonyFor } from "./telephony/registry";
import { synthesizerAdapters, synthesizerFor } from "./tts/registry";

const adapterMaps = {
  stt: transcriberAdapters,
  llm: llmAdapters,
  tts: synthesizerAdapters,
  telephony: telephonyAdapters,
  knowledge: knowledgeStoreAdapters,
  search: webSearchAdapters,
  calendar: calendarAdapters,
};

for (const kind of providerKinds) {
  test(`${kind}: the catalogue's runnable providers are exactly the ones with an adapter`, () => {
    const runnable = providers[kind]
      .filter((provider) => provider.runnable)
      .map((provider) => provider.id)
      .toSorted();
    assert.deepEqual(runnable, Object.keys(adapterMaps[kind]).toSorted());
  });
}

test("each adapter lookup returns the map's entry for an own key and undefined otherwise", () => {
  assert.equal(transcriberFor("deepgram"), transcriberAdapters.deepgram);
  assert.equal(llmFor("anthropic"), llmAdapters.anthropic);
  assert.equal(synthesizerFor("elevenlabs"), synthesizerAdapters.elevenlabs);
  assert.equal(telephonyFor("twilio"), telephonyAdapters.twilio);

  // `toString` is inherited by every object literal, so a plain `in` check or an
  // unguarded index would hand back a function instead of undefined.
  for (const lookup of [transcriberFor, llmFor, synthesizerFor, telephonyFor]) {
    assert.equal(lookup("toString"), undefined);
    assert.equal(lookup("not-a-provider"), undefined);
  }
});
