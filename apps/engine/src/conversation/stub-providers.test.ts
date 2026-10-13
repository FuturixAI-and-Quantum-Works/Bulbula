import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultAgentConfig, type SynthesizerConfig, type TranscriberConfig } from "@voxai/core";
import type { SynthesisEvent, TranscriptEvent } from "@voxai/providers";
import { stubLlm, stubSynthesizer, stubTranscriber } from "./stub-providers.js";

const sampleRate = 16_000;

/** `ms` of a 16kHz linear16 sine at `amplitude` of full scale. */
function sine(ms: number, amplitude: number): Uint8Array {
  const samples = (sampleRate * ms) / 1000;
  const bytes = new Uint8Array(samples * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.sin((2 * Math.PI * 440 * index) / sampleRate) * amplitude * 32767;
    view.setInt16(index * 2, Math.round(value), true);
  }
  return bytes;
}

async function collect<T>(stream: AsyncIterable<T>, into: T[]): Promise<void> {
  for await (const event of stream) into.push(event);
}

test("the stub transcriber reports an utterance once it is followed by half a second of quiet", async () => {
  const controller = new AbortController();
  const opened = await stubTranscriber.open({
    config: defaultAgentConfig.transcriber satisfies TranscriberConfig,
    credentials: {},
    encoding: "linear16",
    sampleRate,
    signal: controller.signal,
  });
  assert.ok(opened.ok);
  const session = opened.value;
  const events: TranscriptEvent[] = [];
  const reading = collect(session.events, events);

  const write = async (frames: number, amplitude: number) => {
    for (let index = 0; index < frames; index += 1) {
      // eslint-disable-next-line no-await-in-loop -- audio frames arrive in order
      await session.write({
        data: sine(20, amplitude),
        encoding: "linear16",
        sampleRate,
        timestampMs: 0,
      });
    }
  };

  await write(15, 0.5);
  await write(20, 0);

  assert.equal(
    events.some((event) => event.type === "final"),
    false,
    "400ms of quiet is a pause, not the end",
  );

  await write(5, 0);
  await session.close();
  await reading;

  assert.deepEqual(
    events.map((event) => event.type),
    ["speech_started", "partial", "partial", "partial", "final", "turn_end"],
  );
  const final = events.find((event) => event.type === "final");
  assert.equal(final?.type === "final" && final.text, "I spoke for 0.3 seconds.");
});

test("the stub model echoes the caller's last turn and stops when aborted", async () => {
  const controller = new AbortController();
  const text: string[] = [];
  for await (const event of stubLlm.generate({
    config: defaultAgentConfig.llm,
    credentials: {},
    messages: [
      { role: "system", content: "Be brief." },
      { role: "user", content: "I spoke for 1.4 seconds." },
    ],
    signal: controller.signal,
  })) {
    if (event.type === "text_delta") text.push(event.text);
    if (text.length === 3) controller.abort();
  }

  assert.equal(text.join(""), "This is the");
});

test("the stub voice stops producing audio the moment it is cancelled", async () => {
  const controller = new AbortController();
  const opened = await stubSynthesizer.open({
    config: defaultAgentConfig.synthesizer satisfies SynthesizerConfig,
    credentials: {},
    encoding: "linear16",
    sampleRate,
    signal: controller.signal,
  });
  assert.ok(opened.ok);
  const session = opened.value;
  const events: SynthesisEvent[] = [];
  const reading = collect(session.events, events);

  await session.speak("one two three four five six seven eight nine ten");
  await session.flush();
  await new Promise((resolve) => setTimeout(resolve, 70));
  await session.cancel();
  const atCancel = events.length;
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.ok(atCancel > 0, "audio was flowing before the cancel");
  assert.equal(events.length, atCancel, "nothing arrives after the cancel");
  assert.equal(
    events.some((event) => event.type === "done"),
    false,
    "the cancelled flush never completes",
  );

  await session.speak("again");
  await session.flush();
  await new Promise((resolve) => setTimeout(resolve, 150));
  await session.close();
  await reading;

  assert.equal(events.at(-1)?.type, "done", "the session keeps working after a cancel");
  const audio = events.find((event) => event.type === "audio");
  assert.equal(audio?.type === "audio" && audio.chunk.data.byteLength, 640, "20ms chunks");
});
