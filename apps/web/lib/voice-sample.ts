import type { AppError, Result } from "@voxai/core";
import { synthesizerConfigSchema } from "@voxai/core";
import type { AudioChunk, Credentials, SynthesizerAdapter } from "@voxai/providers";

/**
 * Speaks a line in a chosen voice and returns it as a WAV file, so a person can hear a
 * voice in the picker even when its provider publishes no sample clip. Sarvam, the
 * provider most Hindi agents use, publishes none.
 *
 * It opens the same streaming session a call uses, speaks one line, and keeps the audio
 * until the provider says the line is done. The dependencies are passed in so the
 * branching can be tested without a database or a network.
 */

export const VOICE_SAMPLE_MAX_CHARACTERS = 300;
const SAMPLE_RATE = 24000;
const TIMEOUT_MS = 15000;

export type VoiceSampleRequest = {
  readonly provider: string;
  readonly model: string;
  readonly voiceId: string;
  readonly text: string;
  readonly language?: string | undefined;
};

export type VoiceSampleResult =
  | { readonly status: "ok"; readonly audio: string }
  | { readonly status: "not_connected" }
  | { readonly status: "unsupported" }
  | { readonly status: "error"; readonly message: string };

export type VoiceSampleDependencies = {
  readonly loadCredentials: (provider: string) => Promise<Result<Credentials>>;
  readonly adapterFor: (provider: string) => SynthesizerAdapter | undefined;
};

export async function speakVoiceSample(
  request: VoiceSampleRequest,
  dependencies: VoiceSampleDependencies,
): Promise<VoiceSampleResult> {
  const adapter = dependencies.adapterFor(request.provider);
  if (adapter === undefined) return { status: "unsupported" };

  const text = request.text.trim().slice(0, VOICE_SAMPLE_MAX_CHARACTERS);
  if (text === "") return { status: "error", message: "Type a line for the voice to say." };

  const credentials = await dependencies.loadCredentials(request.provider);
  if (!credentials.ok) {
    return credentials.error.code === "credential_missing"
      ? { status: "not_connected" }
      : { status: "error", message: credentials.error.message };
  }

  const config = synthesizerConfigSchema.safeParse({
    provider: request.provider,
    model: request.model,
    voiceId: request.voiceId,
  });
  if (!config.success) return { status: "error", message: "Choose a voice to hear." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const params: Parameters<SynthesizerAdapter["open"]>[0] = {
    config: config.data,
    credentials: credentials.value,
    encoding: "linear16",
    sampleRate: SAMPLE_RATE,
    signal: controller.signal,
  };
  const opened = await adapter.open(
    request.language === undefined ? params : { ...params, language: request.language },
  );
  if (!opened.ok) {
    clearTimeout(timer);
    return { status: "error", message: opened.error.message };
  }

  const session = opened.value;
  // An abort ends the provider's stream, but a provider that ignores the signal would
  // hold this request open, so closing the session ends the event loop as well.
  controller.signal.addEventListener("abort", () => void session.close(), { once: true });

  const chunks: AudioChunk[] = [];
  let failure: AppError | undefined;
  try {
    await session.speak(text);
    await session.flush();
    for await (const event of session.events) {
      if (event.type === "audio") chunks.push(event.chunk);
      else if (event.type === "error") {
        failure = event.error;
        break;
      } else break;
    }
  } finally {
    clearTimeout(timer);
    await session.close();
  }

  if (failure !== undefined) return { status: "error", message: failure.message };
  if (chunks.length === 0) {
    return {
      status: "error",
      message: controller.signal.aborted
        ? "The voice took too long to answer. Try again."
        : "The voice returned no audio.",
    };
  }
  return {
    status: "ok",
    audio: `data:audio/wav;base64,${wavFromChunks(chunks).toString("base64")}`,
  };
}

/** 16-bit mono PCM in a WAV container. Mu-law chunks are decoded on the way in. */
export function wavFromChunks(chunks: readonly AudioChunk[]): Buffer {
  const sampleRate = chunks[0]?.sampleRate ?? SAMPLE_RATE;
  const pcm = Buffer.concat(
    chunks.map((chunk) =>
      chunk.encoding === "mulaw" ? pcmFromMulaw(chunk.data) : Buffer.from(chunk.data),
    ),
  );
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function pcmFromMulaw(data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length * 2);
  data.forEach((byte, index) => {
    const value = ~byte & 0xff;
    const sign = value & 0x80;
    const exponent = (value >> 4) & 0x07;
    const mantissa = value & 0x0f;
    const magnitude = (((mantissa << 3) + 0x84) << exponent) - 0x84;
    out.writeInt16LE(sign === 0 ? magnitude : -magnitude, index * 2);
  });
  return out;
}
