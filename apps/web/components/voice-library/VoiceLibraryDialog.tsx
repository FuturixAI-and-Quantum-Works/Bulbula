"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, ButtonLink, Dialog, DialogClose, EmptyState, Text } from "@voxai/ui";
import type { VoiceLists } from "./use-voice-lists";
import type { VoicePlayback } from "./use-voice-playback";
import { VoiceLibraryContent, type VoiceDraft } from "./VoiceLibraryContent";
import { CONNECT_PROVIDERS_HREF } from "./VoiceList";
import {
  selectionFor,
  type VoiceChoice,
  type VoiceSelection,
  type VoiceSlot,
} from "./voice-selection";
import { connectedTtsProviders, providerName } from "./voice-text";

/**
 * The library: every voice a workspace's connected providers offer, each one playable
 * before it is chosen.
 *
 * A choice made here is a draft until Use is pressed, so someone can audition the whole
 * list and still cancel back to the voice they started with. The audio and the voice lists
 * belong to the page that opened the dialog and arrive as props, so a sample playing
 * behind the dialog stops when it opens, nothing plays on after it closes, and a list the
 * page already fetched is not fetched twice.
 */

export type VoiceLibraryDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tts: VoiceSlot;
  connectedProviders: readonly string[];
  language: string;
  greeting: string;
  value: VoiceChoice;
  onSelect: (selection: VoiceSelection) => void;
  playback: VoicePlayback;
  lists: VoiceLists;
};

function draftFrom(slot: VoiceSlot, value: VoiceChoice): VoiceDraft {
  return { provider: slot.provider, ...value };
}

export function VoiceLibraryDialog({
  open,
  onOpenChange,
  tts,
  connectedProviders,
  language,
  greeting,
  value,
  onSelect,
  playback,
  lists,
}: VoiceLibraryDialogProps) {
  const choices = connectedTtsProviders(connectedProviders, tts.provider);
  const [draft, setDraft] = useState(() => draftFrom(tts, value));
  const { stop } = playback;

  useEffect(() => {
    stop();
    if (open) setDraft(draftFrom(tts, value));
  }, [open]);

  const hasChoice = draft.voiceId !== "";
  const choiceName = draft.voiceName ?? draft.voiceId;

  const confirm = () => {
    onSelect(selectionFor(tts, draft.provider, draft));
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Choose a voice"
      description="Press play on any voice to hear it. Your choice is used when you press Use."
      className="w-(--container-voice-library)"
      footer={
        <>
          <Text size="xs" tone="muted" truncate className="me-auto flex-1 basis-48 self-center">
            {hasChoice ? `${choiceName} · ${providerName(draft.provider)}` : "No voice chosen yet"}
          </Text>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button variant="primary" disabled={!hasChoice || choices.length === 0} onClick={confirm}>
            {hasChoice ? `Use ${choiceName}` : "Use voice"}
          </Button>
        </>
      }
    >
      {choices.length === 0 ? (
        <EmptyState
          compact
          title="No voice provider connected"
          description="Connect a text to speech provider to hear and choose its voices."
          action={
            <ButtonLink as={Link} href={CONNECT_PROVIDERS_HREF} variant="primary" size="sm">
              Connect a provider
            </ButtonLink>
          }
        />
      ) : (
        <VoiceLibraryContent
          slot={tts}
          choices={choices}
          language={language}
          greeting={greeting}
          draft={draft}
          onDraftChange={setDraft}
          playback={playback}
          lists={lists}
        />
      )}
    </Dialog>
  );
}
