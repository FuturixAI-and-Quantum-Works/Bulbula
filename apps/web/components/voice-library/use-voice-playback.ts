"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PlayButtonState } from "@voxai/ui";
import type { VoiceSampleResult } from "../../lib/voice-sample";
import { decodePeaks } from "./decode-peaks";
import { useVoiceSource } from "./voice-source";
import { sampleFailureMessage } from "./voice-text";

/**
 * Plays one voice sample at a time, wherever on the page the person pressed play.
 *
 * A sample is either a clip the provider published or a line the voice is asked to speak.
 * A spoken line costs a short wait and a bit of the workspace's provider quota, so each
 * one is kept for the life of the hook, keyed by provider, model, voice, language and
 * text: pressing play again, in any row, replays what is held and asks for nothing.
 *
 * Starting a second sample stops the first. Two voices at once is noise, and the one
 * pressed last is the one the person wants. Whatever is playing stops when the hook's owner
 * goes away, and `stop` is there for an owner that has to stop it sooner, such as a dialog
 * that closes.
 *
 * A sample that cannot be made or played is a `failure` value naming the voice and saying
 * why, for the owner to show beside the voice. It is never swallowed and never a throw.
 */

export type VoiceSample =
  | { readonly kind: "clip"; readonly url: string }
  | {
      readonly kind: "speech";
      readonly provider: string;
      readonly model: string;
      readonly voiceId: string;
      readonly text: string;
      readonly language: string | undefined;
      /** A clip to play instead when the provider cannot speak the line, or is not connected. */
      readonly fallbackUrl: string | undefined;
    };

export type PlaybackOf = {
  readonly status: PlayButtonState;
  /** Seconds played. */
  readonly currentTime: number;
  /** Seconds in the sample, or 0 until it has loaded. */
  readonly duration: number;
};

export type PlaybackFailure = { readonly id: string; readonly message: string };

export type VoicePlayback = {
  /** What is happening to the sample with this id: idle unless it is the one in hand. */
  readonly stateOf: (id: string) => PlaybackOf;
  /** The waveform of the sample last played under this id, once it has been decoded. */
  readonly peaksFor: (id: string) => readonly number[] | null;
  readonly failure: PlaybackFailure | null;
  /** Starts the sample, or pauses it if it is playing, or resumes it if it is paused. */
  readonly toggle: (id: string, sample: VoiceSample) => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly stop: () => void;
  /** Moves the playing sample to a point, in seconds. */
  readonly seek: (seconds: number) => void;
};

type Phase = "loading" | "playing" | "paused";

type ActiveSample = {
  readonly id: string;
  readonly phase: Phase;
  readonly currentTime: number;
  readonly duration: number;
};

type Resolved =
  | { readonly ok: true; readonly src: string; readonly cacheKey: string }
  | { readonly ok: false; readonly message: string };

const IDLE: PlaybackOf = { status: "idle", currentTime: 0, duration: 0 };
const PLAY_FAILED = "That sample could not be played.";
const SPEAK_FAILED = "The sample could not be made. Try again.";
const NO_TEXT = "Type a line for the voice to say.";
/** Playhead moves smaller than this are not worth a render. */
const MIN_STEP_SECONDS = 0.04;

export function useVoicePlayback(): VoicePlayback {
  const source = useVoiceSource();
  const [active, setActive] = useState<ActiveSample | null>(null);
  const [failure, setFailure] = useState<PlaybackFailure | null>(null);
  const [, setPeaksVersion] = useState(0);

  const activeRef = useRef<ActiveSample | null>(null);
  activeRef.current = active;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const frameRef = useRef(0);
  // Bumped by every start and stop. A reply that arrives under an old number is dropped,
  // so a slow sample cannot start after the person has moved on.
  const requestRef = useRef(0);
  const audioCache = useRef(new Map<string, string>());
  const peaksCache = useRef(new Map<string, readonly number[]>());
  const keyById = useRef(new Map<string, string>());

  const stopAudio = useCallback(() => {
    requestRef.current += 1;
    cancelAnimationFrame(frameRef.current);
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio !== null) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
  }, []);

  const stop = useCallback(() => {
    stopAudio();
    setActive(null);
  }, [stopAudio]);

  useEffect(() => stopAudio, [stopAudio]);

  const fail = useCallback(
    (id: string, message: string) => {
      stopAudio();
      setActive(null);
      setFailure({ id, message });
    },
    [stopAudio],
  );

  const run = useCallback(
    (audio: HTMLAudioElement, id: string, token: number) => {
      audio.play().catch(() => {
        if (requestRef.current === token) fail(id, PLAY_FAILED);
      });
    },
    [fail],
  );

  const begin = useCallback(
    (id: string, src: string, token: number) => {
      const audio = new Audio(src);
      audioRef.current = audio;
      const isCurrent = () => requestRef.current === token;
      const patch = (change: Partial<Omit<ActiveSample, "id">>) =>
        setActive((previous) => (previous?.id === id ? { ...previous, ...change } : previous));
      const follow = () => {
        if (!isCurrent()) return;
        setActive((previous) =>
          previous?.id === id &&
          Math.abs(previous.currentTime - audio.currentTime) > MIN_STEP_SECONDS
            ? { ...previous, currentTime: audio.currentTime }
            : previous,
        );
        frameRef.current = requestAnimationFrame(follow);
      };

      audio.addEventListener("loadedmetadata", () => {
        if (isCurrent() && Number.isFinite(audio.duration)) patch({ duration: audio.duration });
      });
      audio.addEventListener("playing", () => {
        if (!isCurrent()) return;
        patch({ phase: "playing" });
        cancelAnimationFrame(frameRef.current);
        frameRef.current = requestAnimationFrame(follow);
      });
      audio.addEventListener("waiting", () => {
        if (isCurrent()) patch({ phase: "loading" });
      });
      audio.addEventListener("pause", () => {
        if (!isCurrent() || audio.ended) return;
        cancelAnimationFrame(frameRef.current);
        patch({ phase: "paused", currentTime: audio.currentTime });
      });
      audio.addEventListener("ended", () => {
        if (isCurrent()) stop();
      });
      audio.addEventListener("error", () => {
        if (isCurrent()) fail(id, PLAY_FAILED);
      });
      run(audio, id, token);
    },
    [fail, run, stop],
  );

  const resolve = useCallback(
    async (sample: VoiceSample): Promise<Resolved> => {
      if (sample.kind === "clip") return { ok: true, src: sample.url, cacheKey: sample.url };

      const text = sample.text.trim();
      if (text === "") return { ok: false, message: NO_TEXT };
      const cacheKey = [
        sample.provider,
        sample.model,
        sample.voiceId,
        sample.language ?? "",
        text,
      ].join("\u0000");
      const held = audioCache.current.get(cacheKey);
      if (held !== undefined) return { ok: true, src: held, cacheKey };

      let result: VoiceSampleResult;
      try {
        result = await source.speak({
          provider: sample.provider,
          model: sample.model,
          voiceId: sample.voiceId,
          text,
          language: sample.language,
        });
      } catch {
        return { ok: false, message: SPEAK_FAILED };
      }
      if (result.status === "ok") {
        audioCache.current.set(cacheKey, result.audio);
        return { ok: true, src: result.audio, cacheKey };
      }
      if (result.status !== "error" && sample.fallbackUrl !== undefined) {
        return { ok: true, src: sample.fallbackUrl, cacheKey: sample.fallbackUrl };
      }
      return { ok: false, message: sampleFailureMessage(sample.provider, result) };
    },
    [source],
  );

  const start = useCallback(
    async (id: string, sample: VoiceSample) => {
      stopAudio();
      const token = requestRef.current;
      setFailure(null);
      setActive({ id, phase: "loading", currentTime: 0, duration: 0 });

      const resolved = await resolve(sample);
      if (requestRef.current !== token) return;
      if (!resolved.ok) {
        setActive(null);
        setFailure({ id, message: resolved.message });
        return;
      }

      keyById.current.set(id, resolved.cacheKey);
      begin(id, resolved.src, token);
      if (!peaksCache.current.has(resolved.cacheKey)) {
        const peaks = await decodePeaks(resolved.src);
        if (peaks !== null) {
          peaksCache.current.set(resolved.cacheKey, peaks);
          setPeaksVersion((version) => version + 1);
        }
      }
    },
    [begin, resolve, stopAudio],
  );

  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const resume = useCallback(() => {
    const audio = audioRef.current;
    const current = activeRef.current;
    if (audio !== null && current !== null) run(audio, current.id, requestRef.current);
  }, [run]);

  const toggle = useCallback(
    (id: string, sample: VoiceSample) => {
      const current = activeRef.current;
      if (current?.id !== id) {
        void start(id, sample);
        return;
      }
      if (current.phase === "playing") pause();
      else if (current.phase === "paused") resume();
    },
    [pause, resume, start],
  );

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (audio === null) return;
    const target = Math.min(
      Math.max(seconds, 0),
      Number.isFinite(audio.duration) ? audio.duration : 0,
    );
    audio.currentTime = target;
    setActive((previous) => (previous === null ? previous : { ...previous, currentTime: target }));
  }, []);

  const stateOf = (id: string): PlaybackOf =>
    active?.id === id
      ? { status: active.phase, currentTime: active.currentTime, duration: active.duration }
      : IDLE;

  const peaksFor = (id: string): readonly number[] | null => {
    const key = keyById.current.get(id);
    return key === undefined ? null : (peaksCache.current.get(key) ?? null);
  };

  return { stateOf, peaksFor, failure, toggle, pause, resume, stop, seek };
}
