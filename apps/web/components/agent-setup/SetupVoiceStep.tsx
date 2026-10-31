"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Key01Icon, PauseIcon, PlayIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { findProvider } from "@voxai/core";
import type { Voice } from "@voxai/providers";
import {
  Button,
  Callout,
  ChoiceList,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Row,
  Skeleton,
  Stack,
  Text,
  TextLink,
  toast,
} from "@voxai/ui";
import { listProviderVoices } from "../../app/(dashboard)/agents/voice-actions";
import type { VoiceListResult } from "../../lib/voice-catalog";
import { CONNECT_PROVIDER_HREF } from "../agent-builder/ProviderConnectionNote";
import type { SetupState } from "./setup-state";

/**
 * Step two: how the agent sounds.
 *
 * The provider's own voice list as one set of rows, each with a sample to play before
 * choosing. Search narrows it; "Enter an id instead" is the way out for a cloned or
 * custom voice that no public list holds, and the only way when the provider cannot list
 * voices at all, so an agent is never stuck for want of a voice.
 *
 * Its own list rather than the builder's `VoicePicker`: the builder edits one voice
 * among many settings and keeps its own card-per-voice layout, while setup has one
 * question to ask and lays the answers out as a single choice list.
 *
 * Only one sample plays at a time. Two overlapping previews are noise, and the one the
 * person pressed second is the one they want to hear.
 */

export type SetupVoiceStepProps = {
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  /** The voice provider setup chose, or null when the workspace has none connected. */
  voiceProvider: string | null;
  error: string | undefined;
};

type VoiceListState = { readonly status: "loading" } | VoiceListResult;

function describeVoice(voice: Voice): string {
  const parts: string[] = [];
  if (voice.gender !== undefined)
    parts.push(voice.gender === "female" ? "Female" : voice.gender === "male" ? "Male" : "Neutral");
  if (voice.languages !== undefined && voice.languages.length > 0) {
    parts.push(voice.languages.slice(0, 2).join(", "));
  }
  return parts.join(" · ");
}

function matches(voice: Voice, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return [voice.name, voice.id, voice.gender ?? "", ...(voice.languages ?? [])].some((part) =>
    part.toLowerCase().includes(needle),
  );
}

export function SetupVoiceStep({ state, onChange, voiceProvider, error }: SetupVoiceStepProps) {
  if (voiceProvider === null) {
    return (
      <Callout tone="warning" title="No voice provider connected">
        Connect one on the Connections page, such as Sarvam or ElevenLabs, to choose a voice.
      </Callout>
    );
  }
  return <VoiceList provider={voiceProvider} state={state} onChange={onChange} error={error} />;
}

function VoiceList({
  provider,
  state,
  onChange,
  error,
}: {
  provider: string;
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  error: string | undefined;
}) {
  const [list, setList] = useState<VoiceListState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [isTypingId, setIsTypingId] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const providerName = findProvider("tts", provider)?.name ?? provider;

  function stopPreview(): void {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlayingId(null);
  }

  // Fetched when the provider changes. `cancelled` drops a response that arrives after
  // the provider has already changed, so a slow list cannot overwrite the newer one.
  useEffect(() => {
    let cancelled = false;
    setList({ status: "loading" });
    setQuery("");
    audioRef.current?.pause();
    audioRef.current = null;
    setPlayingId(null);

    listProviderVoices(provider)
      .then((result) => {
        if (!cancelled) setList(result);
      })
      .catch(() => {
        if (!cancelled)
          setList({ status: "error", message: "The voice list could not be loaded." });
      });

    return () => {
      cancelled = true;
    };
  }, [provider]);

  // A sample must not keep playing after the step is gone.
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

  const choose = (voice: Voice): void =>
    onChange({
      voice: { voiceId: voice.id, voiceName: voice.name, voiceGender: voice.gender },
    });

  const showsIdField = isTypingId || (list.status !== "loading" && list.status !== "ok");
  const voices = list.status === "ok" ? list.voices.filter((voice) => matches(voice, query)) : [];

  return (
    <Stack gap="md">
      {list.status === "ok" ? (
        <Row gap="sm" align="center">
          {isTypingId ? null : (
            <Input
              type="search"
              aria-label="Search voices"
              placeholder="Search by name, language or gender"
              startAdornment={<Icon icon={Search01Icon} size="sm" />}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              wrapperClassName="grow basis-56 min-w-0"
            />
          )}
          <Button
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={Key01Icon} size="sm" />}
            onClick={() => setIsTypingId((current) => !current)}
          >
            {isTypingId ? "Pick from the list" : "Enter an id instead"}
          </Button>
        </Row>
      ) : null}

      {list.status === "loading" ? (
        <Stack gap="sm" aria-busy="true" aria-label="Loading voices">
          <Skeleton height="3.5rem" />
          <Skeleton height="3.5rem" />
          <Skeleton height="3.5rem" />
        </Stack>
      ) : null}

      {list.status === "not_connected" ? (
        <Callout tone="warning" title="This provider is not connected">
          Connect the key to browse and play voices. Until then, type a voice id below.{" "}
          <TextLink as={Link} href={CONNECT_PROVIDER_HREF} tone="accent" variant="inline">
            Connect it
          </TextLink>
        </Callout>
      ) : null}

      {list.status === "unsupported" ? (
        <Text size="sm" tone="muted">
          This provider does not offer a voice list, so enter the voice id directly.
        </Text>
      ) : null}

      {list.status === "error" ? (
        <Callout tone="danger" title="Could not load voices">
          {list.message} You can still type a voice id below.{" "}
          <TextLink as={Link} href={CONNECT_PROVIDER_HREF} tone="accent" variant="inline">
            Check the connection
          </TextLink>
          .
        </Callout>
      ) : null}

      {list.status === "ok" && !isTypingId ? (
        voices.length === 0 ? (
          <EmptyState
            compact
            title="No voices match"
            description="Try a different name or language, or enter an id instead."
          />
        ) : (
          <ChoiceList
            label="Voice"
            labelHidden
            chosenLabel="Chosen"
            value={state.voice.voiceId}
            onChange={(id) => {
              const voice = voices.find((candidate) => candidate.id === id);
              if (voice !== undefined) choose(voice);
            }}
            options={voices.map((voice) => ({
              value: voice.id,
              title: voice.name,
              description: describeVoice(voice) === "" ? undefined : describeVoice(voice),
              action:
                voice.previewUrl === undefined ? undefined : (
                  <IconButton
                    label={
                      playingId === voice.id
                        ? `Stop the sample of ${voice.name}`
                        : `Play a sample of ${voice.name}`
                    }
                    size="sm"
                    variant="secondary"
                    icon={<Icon icon={playingId === voice.id ? PauseIcon : PlayIcon} size="sm" />}
                    onClick={() => togglePreview(voice)}
                  />
                ),
            }))}
          />
        )
      ) : null}

      {showsIdField ? (
        <Field label="Voice id" hint="Exactly as the provider names it." error={error}>
          {(control) => (
            <Input
              {...control}
              placeholder="Voice id"
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              value={state.voice.voiceId}
              onChange={(event) =>
                onChange({
                  voice: {
                    voiceId: event.target.value.trim(),
                    voiceName: null,
                    voiceGender: undefined,
                  },
                })
              }
            />
          )}
        </Field>
      ) : error === undefined ? null : (
        <Text size="xs" tone="danger" role="alert">
          {error}
        </Text>
      )}

      {list.status === "ok" ? (
        <Text size="xs" tone="subtle">
          {`${list.voices.length} ${list.voices.length === 1 ? "voice" : "voices"} · Provided by ${providerName}`}
        </Text>
      ) : null}
    </Stack>
  );
}
