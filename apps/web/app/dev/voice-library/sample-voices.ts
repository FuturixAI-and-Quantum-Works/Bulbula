import type { Voice } from "@voxai/providers";
import type { VoiceSource } from "../../../components/voice-library/voice-source";
import type { VoiceListResult } from "../../../lib/voice-catalog";
import type { VoiceSampleResult } from "../../../lib/voice-sample";

/**
 * Development only: voices and audio for the voice library preview.
 *
 * The real actions refuse without a session, so the preview hands the library these
 * instead. Each voice "speaks" as a short synthesized tone whose pitch comes from its id,
 * which is enough to hear that one sample stops when the next starts and to scrub a clip.
 *
 * Sarvam's voices carry no sample clip, as in production, so pressing play there takes the
 * speak path. ElevenLabs' voices carry one, so pressing play there takes the clip path.
 * Deepgram's list fails, to show the error state.
 */

const LATENCY_MS = 600;
const SAMPLE_RATE = 16000;
const CLIP_SECONDS = 2.6;
const SPEECH_SECONDS = 3.4;
const SYLLABLES_PER_SECOND = 3.4;
const LOUDNESS = 0.28;
const BYTES_PER_SAMPLE = 2;
const WAV_HEADER_BYTES = 44;

function wait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LATENCY_MS);
  });
}

function pitchOf(seed: string): number {
  let hash = 5381;
  for (const character of seed) hash = (hash * 33 + character.charCodeAt(0)) % 100003;
  return 150 + (hash % 180);
}

function writeText(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

/** A mono 16-bit WAV of syllable-like pulses at a pitch, as a data URL a browser can play. */
export function toneUrl(seed: string, seconds: number): string {
  const count = Math.round(seconds * SAMPLE_RATE);
  const dataBytes = count * BYTES_PER_SAMPLE;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);
  writeText(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeText(view, 8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * BYTES_PER_SAMPLE, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, 16, true);
  writeText(view, 36, "data");
  view.setUint32(40, dataBytes, true);

  const pitch = pitchOf(seed);
  for (let index = 0; index < count; index += 1) {
    const time = index / SAMPLE_RATE;
    const pulse = Math.sin(Math.PI * ((time * SYLLABLES_PER_SECOND) % 1)) ** 2;
    const fade = Math.min(time * 20, (seconds - time) * 20, 1);
    const wave = Math.sin(2 * Math.PI * pitch * time) + 0.4 * Math.sin(4 * Math.PI * pitch * time);
    const sample = Math.round(wave * pulse * fade * LOUDNESS * 32767);
    view.setInt16(WAV_HEADER_BYTES + index * BYTES_PER_SAMPLE, sample, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let start = 0; start < bytes.length; start += chunk) {
    binary += String.fromCharCode(...bytes.subarray(start, start + chunk));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function sarvamVoices(): readonly Voice[] {
  const names: readonly (readonly [string, "female" | "male"])[] = [
    ["Anushka", "female"],
    ["Abhilash", "male"],
    ["Manisha", "female"],
    ["Vidya", "female"],
    ["Arya", "female"],
    ["Karun", "male"],
    ["Hitesh", "male"],
    ["Meera", "female"],
  ];
  return names.map(([name, gender]) => ({
    id: name.toLowerCase(),
    name,
    gender,
    languages: ["hi-IN", "en-IN"],
  }));
}

function elevenLabsVoices(): readonly Voice[] {
  const names: readonly (readonly [string, "female" | "male"])[] = [
    ["Rachel", "female"],
    ["Adam", "male"],
    ["Domi", "female"],
    ["Bella", "female"],
    ["Antoni", "male"],
    ["Elli", "female"],
    ["Josh", "male"],
    ["Sam", "male"],
  ];
  return names.map(([name, gender]) => ({
    id: `el-${name.toLowerCase()}`,
    name,
    gender,
    languages: ["en-US"],
    previewUrl: toneUrl(name, CLIP_SECONDS),
  }));
}

async function listVoices(provider: string): Promise<VoiceListResult> {
  await wait();
  switch (provider) {
    case "sarvam":
      return { status: "ok", voices: sarvamVoices() };
    case "elevenlabs":
      return { status: "ok", voices: elevenLabsVoices() };
    case "deepgram":
      return { status: "error", message: "The provider answered 503 Service Unavailable." };
    default:
      return { status: "not_connected" };
  }
}

async function speak(request: { readonly voiceId: string }): Promise<VoiceSampleResult> {
  await wait();
  return { status: "ok", audio: toneUrl(request.voiceId, SPEECH_SECONDS) };
}

export const sampleVoiceSource: VoiceSource = { listVoices, speak };
