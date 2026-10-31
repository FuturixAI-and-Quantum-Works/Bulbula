"use client";

import { useEffect, useRef, useState } from "react";
import { findProvider } from "@voxai/core";
import type { Voice } from "@voxai/providers";
import { toast } from "@voxai/ui";
import { listProviderVoices } from "../../app/(dashboard)/agents/voice-actions";
import { withProviderName } from "../../lib/provider-message";
import type { VoiceListResult } from "../../lib/voice-catalog";

/**
 * A provider's voice list and the sample that is playing from it, for the builder's
 * voice picker and the setup flow's.
 *
 * The list is fetched when the provider changes. `cancelled` drops a response that
 * arrives after the provider has changed again, so a slow list cannot overwrite the
 * newer one. A provider of `null` fetches nothing and stays `loading`.
 *
 * Only one sample plays at a time. Two overlapping samples are noise, and the one
 * pressed second is the one the person wants to hear. A sample stops when the provider
 * changes and when the component goes.
 */

export type VoiceCatalog = {
  list: { readonly status: "loading" } | VoiceListResult;
  /** The voice whose sample is playing, or null. */
  playingId: string | null;
  /** Starts a voice's sample, or stops it when it is the one playing. */
  togglePreview: (voice: Voice) => void;
};

export function useVoiceCatalog(provider: string | null): VoiceCatalog {
  const [list, setList] = useState<VoiceCatalog["list"]>({ status: "loading" });
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  function stopPreview(): void {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlayingId(null);
  }

  useEffect(() => {
    let cancelled = false;
    setList({ status: "loading" });
    audioRef.current?.pause();
    audioRef.current = null;
    setPlayingId(null);
    if (provider === null) return;

    listProviderVoices(provider)
      .then((result) => {
        if (cancelled) return;
        // The adapter's message opens with the registry id ("elevenlabs rejected the
        // credentials"), so the error reads with the name a person knows it by.
        const name = findProvider("tts", provider)?.name ?? provider;
        setList(
          result.status === "error"
            ? { ...result, message: withProviderName(result.message, provider, name) }
            : result,
        );
      })
      .catch(() => {
        if (!cancelled) {
          setList({ status: "error", message: "The voice list could not be loaded." });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [provider]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
    },
    [],
  );

  function togglePreview(voice: Voice): void {
    if (voice.previewUrl === undefined) return;
    if (playingId === voice.id) {
      stopPreview();
      return;
    }
    stopPreview();
    const audio = new Audio(voice.previewUrl);
    audio.addEventListener("ended", () => setPlayingId(null));
    audioRef.current = audio;
    setPlayingId(voice.id);
    audio.play().catch(() => {
      setPlayingId(null);
      toast.error("That sample could not be played.");
    });
  }

  return { list, playingId, togglePreview };
}
