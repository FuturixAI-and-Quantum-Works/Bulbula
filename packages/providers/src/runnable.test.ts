import assert from "node:assert/strict";
import { test } from "node:test";
import { providerKinds, providers, type ProviderKind } from "@voxai/core";
import { llmAdapters } from "./llm/registry";
import { transcriberAdapters } from "./stt/registry";
import { telephonyAdapters } from "./telephony/registry";
import { synthesizerAdapters } from "./tts/registry";

const adapterMaps = {
  stt: transcriberAdapters,
  llm: llmAdapters,
  tts: synthesizerAdapters,
  telephony: telephonyAdapters,
} satisfies Record<ProviderKind, object>;

for (const kind of providerKinds) {
  test(`${kind}: the catalogue's runnable providers are exactly the ones with an adapter`, () => {
    const runnable = providers[kind]
      .filter((provider) => provider.runnable)
      .map((provider) => provider.id)
      .toSorted();
    assert.deepEqual(runnable, Object.keys(adapterMaps[kind]).toSorted());
  });
}
