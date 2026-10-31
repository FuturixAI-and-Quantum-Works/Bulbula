"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PauseIcon, PlayIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { findProvider } from "@voxai/core";
import type { Voice } from "@voxai/providers";
import {
  Badge,
  Button,
  ButtonLink,
  Callout,
  Card,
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
  type FieldControlProps,
} from "@voxai/ui";
import { listProviderVoices } from "../../app/(dashboard)/agents/voice-actions";
import type { VoiceListResult } from "../../lib/voice-catalog";
import { guided, VOICE_GUIDANCE } from "../../lib/agent-guidance";
import { CONNECT_PROVIDER_HREF } from "./ProviderConnectionNote";

/**
 * Choosing a voice: the provider's own list, with a sample to hear before committing.
 *
 * A raw voice id is something nobody can choose between. This lists what the connected
 * provider offers (every TTS adapter here can), plays each voice's sample, and writes
 * the id and a readable name together, so the agent list can show the voice without
 * calling the provider.
 *
 * It degrades rather than disappears. Without a connected key, with a provider that
 * failed, or for a voice the list does not hold (a cloned or custom voice is not in a
 * public catalogue), the id field is still there, because an agent that cannot be given
 * its voice is an agent that cannot be saved.
 *
 * Only one sample plays at a time. Two overlapping previews are noise, and the one the
 * user pressed second is the one they want to hear.
 */

export type VoicePickerProps = {
  /** The text-to-speech provider whose voices to list. */
  provider: string;
  voiceId: string;
  voiceName: string | undefined;
  /**
   * `voiceGender` is the catalogue's, and undefined when it does not say, which also
   * clears a gender set by hand for the previous voice.
   */
  onSelect: (voice: {
    voiceId: string;
    voiceName: string | undefined;
    voiceGender: Voice["gender"];
  }) => void;
  error: string | undefined;
};

/** What the picker knows about the list: still loading, or one of the four outcomes. */
type VoiceListState = { readonly status: "loading" } | VoiceListResult;

function describeVoice(voice: Voice): string {
  const parts: string[] = [];
  if (voice.gender !== undefined) parts.push(voice.gender);
  if (voice.languages !== undefined && voice.languages.length > 0) {
    parts.push(voice.languages.slice(0, 2).join(", "));
  }
  return parts.join(" · ");
}

/**
 * A provider's own error opens with its registry id, as in "elevenlabs rejected the
 * credentials". The name a person knows it by is the registry's.
 */
function withProviderName(message: string, providerId: string): string {
  const name = findProvider("tts", providerId)?.name;
  return name !== undefined && message.startsWith(providerId)
    ? `${name}${message.slice(providerId.length)}`
    : message;
}

function matches(voice: Voice, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return true;
  return [voice.name, voice.id, voice.gender ?? "", ...(voice.languages ?? [])].some((part) =>
    part.toLowerCase().includes(needle),
  );
}

export function VoicePicker({ provider, voiceId, voiceName, onSelect, error }: VoicePickerProps) {
  const [list, setList] = useState<VoiceListState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [isTypingId, setIsTypingId] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  function stopPreview(): void {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlayingId(null);
  }

  // Fetched when the provider changes. `cancelled` drops a response that arrives after
  // the user has already switched provider, so a slow ElevenLabs list cannot overwrite
  // Deepgram's.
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
        if (!cancelled) {
          setList({ status: "error", message: "The voice list could not be loaded." });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [provider]);

  // A preview must not keep playing after the picker is gone.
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
      toast.error("That preview could not be played.");
    });
  }

  const showsIdField = isTypingId || (list.status !== "loading" && list.status !== "ok");

  const idField = (control: FieldControlProps) => (
    <Stack gap="sm">
      <Input
        {...control}
        placeholder="Voice id, exactly as the provider names it"
        maxLength={200}
        autoComplete="off"
        spellCheck={false}
        value={voiceId}
        onChange={(event) =>
          onSelect({
            voiceId: event.target.value.trim(),
            voiceName: undefined,
            voiceGender: undefined,
          })
        }
      />
    </Stack>
  );

  const voices = list.status === "ok" ? list.voices.filter((voice) => matches(voice, query)) : [];

  return (
    <Field {...guided(VOICE_GUIDANCE.voiceId)} required error={error}>
      {(control) => (
        <Stack gap="md">
          <Row gap="sm" align="center" justify="between">
            <Text size="sm" tone="muted">
              {voiceId === "" ? (
                "No voice chosen yet. The agent cannot take a call without one."
              ) : (
                <>
                  Selected{" "}
                  <Text as="span" size="sm" weight="medium" tone="inherit">
                    {voiceName === undefined || voiceName === "" ? voiceId : voiceName}
                  </Text>
                </>
              )}
            </Text>
            {list.status === "ok" ? (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setIsTypingId((current) => !current)}
              >
                {isTypingId ? "Pick from the list" : "Enter an id instead"}
              </Button>
            ) : null}
          </Row>

          {list.status === "loading" ? (
            <Stack gap="sm" aria-busy="true" aria-label="Loading voices">
              <Skeleton height="3.5rem" />
              <Skeleton height="3.5rem" />
              <Skeleton height="3.5rem" />
            </Stack>
          ) : null}

          {list.status === "not_connected" ? (
            <Callout
              tone="warning"
              title="This provider is not connected"
              action={
                <ButtonLink as={Link} href={CONNECT_PROVIDER_HREF} variant="secondary" size="sm">
                  Connect it
                </ButtonLink>
              }
            >
              Connect the key to browse and preview voices. Until then, type a voice id below.
            </Callout>
          ) : null}

          {list.status === "unsupported" ? (
            <Text size="sm" tone="muted">
              This provider does not offer a voice list, so enter the voice id directly.
            </Text>
          ) : null}

          {list.status === "error" ? (
            <Callout tone="danger" title="Could not load voices">
              {withProviderName(list.message, provider)} You can still type a voice id below.{" "}
              <TextLink as={Link} href={CONNECT_PROVIDER_HREF} tone="accent" variant="inline">
                Check the connection
              </TextLink>
              .
            </Callout>
          ) : null}

          {list.status === "ok" && !isTypingId ? (
            <Stack gap="sm">
              <Input
                {...control}
                type="search"
                placeholder="Search by name, language or gender"
                aria-label="Search voices"
                startAdornment={<Icon icon={Search01Icon} size="sm" />}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />

              {voices.length === 0 ? (
                <EmptyState
                  compact
                  title="No voices match"
                  description="Try a different name or language, or enter an id instead."
                />
              ) : (
                <Stack
                  as="ul"
                  gap="xs"
                  className="max-h-panel-scroll overflow-y-auto list-none m-0 p-0"
                >
                  {voices.map((voice) => {
                    const isSelected = voice.id === voiceId;
                    const detail = describeVoice(voice);
                    return (
                      <Card key={voice.id} as="li" padding="sm" selected={isSelected}>
                        <Row gap="sm" align="center" justify="between" wrap={false}>
                          <Stack gap="none" className="min-w-0">
                            <Row gap="sm" align="center">
                              <Text size="sm" weight="medium" truncate>
                                {voice.name}
                              </Text>
                              {isSelected ? (
                                <Badge size="sm" tone="neutral">
                                  Selected
                                </Badge>
                              ) : null}
                            </Row>
                            {detail === "" ? null : (
                              <Text size="xs" tone="muted" truncate>
                                {detail}
                              </Text>
                            )}
                          </Stack>
                          <Row gap="xs" align="center" wrap={false} className="shrink-0">
                            {voice.previewUrl === undefined ? null : (
                              <IconButton
                                label={
                                  playingId === voice.id
                                    ? `Stop the preview of ${voice.name}`
                                    : `Play a preview of ${voice.name}`
                                }
                                size="sm"
                                variant="secondary"
                                round
                                icon={
                                  <Icon
                                    icon={playingId === voice.id ? PauseIcon : PlayIcon}
                                    size="sm"
                                  />
                                }
                                onClick={() => togglePreview(voice)}
                              />
                            )}
                            <Button
                              variant={isSelected ? "secondary" : "primary"}
                              size="sm"
                              disabled={isSelected}
                              onClick={() =>
                                onSelect({
                                  voiceId: voice.id,
                                  voiceName: voice.name,
                                  voiceGender: voice.gender,
                                })
                              }
                            >
                              {isSelected ? "Chosen" : "Use voice"}
                            </Button>
                          </Row>
                        </Row>
                      </Card>
                    );
                  })}
                </Stack>
              )}
            </Stack>
          ) : null}

          {showsIdField ? idField(control) : null}
        </Stack>
      )}
    </Field>
  );
}
