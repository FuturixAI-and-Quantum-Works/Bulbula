import { createHash } from "node:crypto";
import type { AudioProfile, SynthesizerConfig } from "@voxai/core";
import type { AudioChunk, Credentials, SynthesizerAdapter } from "@voxai/providers";
import { log } from "../log.js";

/**
 * Greeting audio, synthesised before the caller is there to hear it.
 *
 * Without this the greeting waited for the voice provider's connection to open and then
 * for its first audio, about 0.9 seconds with Sarvam, after the caller had already said
 * hello. An outbound call rings for several seconds first, so the greeting is synthesised
 * while it rings and plays the instant the call connects. Kept for an hour afterwards,
 * so the same agent's next call, inbound ones included, starts at once too.
 *
 * The audio is shared as it arrives rather than once it is complete: a greeting still
 * being synthesised when the caller answers starts playing from its first chunk.
 */

/** How long a greeting is kept after it was made. Its voice settings are in the key. */
const KEEP_MS = 60 * 60 * 1000;
/** At most this many greetings are kept; the oldest goes first. */
const MAX_ENTRIES = 200;
/** A synthesis that has not finished by now is abandoned, and the call speaks live. */
const SYNTHESIS_TIMEOUT_MS = 10_000;

/**
 * One greeting's audio: the chunks so far, and whether more are coming.
 *
 * `failed` with no chunks means nothing usable was made, and the call falls back to
 * speaking the greeting live.
 */
export class PreparedAudio {
  private readonly chunks: AudioChunk[] = [];
  private finished = false;
  private failedFlag = false;
  private waiters: (() => void)[] = [];

  push(chunk: AudioChunk): void {
    this.chunks.push(chunk);
    this.wake();
  }

  finish(failed: boolean): void {
    this.finished = true;
    this.failedFlag = failed;
    this.wake();
  }

  get failed(): boolean {
    return this.failedFlag;
  }

  get isEmpty(): boolean {
    return this.chunks.length === 0;
  }

  /** Waits until there is at least one chunk or the synthesis has ended. */
  async firstChunkOrEnd(): Promise<void> {
    while (this.chunks.length === 0 && !this.finished) {
      // eslint-disable-next-line no-await-in-loop -- woken by the next push or finish
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }

  /** Every chunk, from the first, waiting for the rest as they are synthesised. */
  async *stream(): AsyncIterable<AudioChunk> {
    let index = 0;
    while (true) {
      const chunk = this.chunks[index];
      if (chunk !== undefined) {
        index += 1;
        yield chunk;
        continue;
      }
      if (this.finished) return;
      // eslint-disable-next-line no-await-in-loop -- woken by the next push or finish
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolve of waiters) resolve();
  }
}

type Entry = { readonly audio: PreparedAudio; readonly createdAt: number };

const entries = new Map<string, Entry>();

export type GreetingRequest = {
  readonly callId: string;
  readonly text: string;
  readonly synthesizer: {
    readonly adapter: SynthesizerAdapter;
    readonly credentials: Credentials;
  };
  readonly config: SynthesizerConfig;
  readonly language: string;
  /** The call's media format, which the audio is synthesised in. */
  readonly audio: AudioProfile;
};

/**
 * What makes two greetings the same audio. The credentials are left out on purpose: they
 * change who pays, not what it sounds like.
 */
function keyFor(request: GreetingRequest): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        request.synthesizer.adapter.providerId,
        request.config,
        request.language,
        request.audio.encoding,
        request.audio.sampleRate,
        request.text,
      ]),
    )
    .digest("hex");
}

function evictStale(now: number): void {
  for (const [key, entry] of entries) {
    if (now - entry.createdAt > KEEP_MS) entries.delete(key);
  }
  // Oldest first: a `Map` iterates in insertion order.
  for (const key of entries.keys()) {
    if (entries.size <= MAX_ENTRIES) break;
    entries.delete(key);
  }
}

async function synthesise(request: GreetingRequest, audio: PreparedAudio): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SYNTHESIS_TIMEOUT_MS);
  // Never what keeps a draining process alive.
  timer.unref();
  try {
    const opened = await request.synthesizer.adapter.open({
      config: request.config,
      credentials: request.synthesizer.credentials,
      encoding: request.audio.encoding,
      sampleRate: request.audio.sampleRate,
      language: request.language,
      signal: controller.signal,
    });
    if (!opened.ok) {
      audio.finish(true);
      return;
    }
    const session = opened.value;
    await session.speak(request.text);
    await session.flush();
    let failed = true;
    for await (const event of session.events) {
      if (event.type === "audio") audio.push(event.chunk);
      if (event.type === "done") {
        failed = false;
        break;
      }
      if (event.type === "error") break;
    }
    audio.finish(failed);
    await session.close();
  } catch {
    audio.finish(true);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The greeting's audio, synthesising it if it is not already kept or being made.
 *
 * Never throws and never waits: the returned audio fills in the background. A synthesis
 * that fails is forgotten, so the next call tries again.
 */
export function prepareGreeting(request: GreetingRequest): PreparedAudio | null {
  if (request.text.trim() === "") return null;
  const now = Date.now();
  evictStale(now);
  const key = keyFor(request);
  const kept = entries.get(key);
  if (kept !== undefined && !kept.audio.failed) return kept.audio;

  const audio = new PreparedAudio();
  entries.set(key, { audio, createdAt: now });
  void synthesise(request, audio).then(() => {
    if (audio.failed) {
      log.warn("The greeting could not be prepared ahead; it will be spoken live.", {
        callId: request.callId,
      });
      if (entries.get(key)?.audio === audio) entries.delete(key);
    }
  });
  return audio;
}

/** Forgets every kept greeting. For tests. */
export function clearPreparedGreetings(): void {
  entries.clear();
}
