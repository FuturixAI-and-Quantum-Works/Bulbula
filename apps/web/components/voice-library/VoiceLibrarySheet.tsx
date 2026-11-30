"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Button,
  ButtonLink,
  Drawer,
  DrawerClose,
  EmptyState,
  SheetFooter,
  Stack,
  Text,
} from "@voxai/ui";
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
 * before it is chosen, in a panel from the trailing edge.
 *
 * A sheet rather than a centred dialog because it is a place to browse, not a question to
 * answer: the page stays beside it, the list gets the full height, and Use stays pinned at
 * the bottom however far the list scrolls.
 *
 * A choice made here is a draft until Use is pressed, so someone can audition the whole
 * list and still cancel back to the voice they started with. The audio and the voice lists
 * belong to the page that opened the sheet and arrive as props, so a sample playing behind
 * it stops when it opens, nothing plays on after it closes, and a list the page already
 * fetched is not fetched twice.
 */

export type VoiceLibrarySheetProps = {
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

export function VoiceLibrarySheet({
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
}: VoiceLibrarySheetProps) {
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
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Choose a voice"
      description="Press play to hear a voice. Nothing changes until you press Use."
      side="end"
      width="wide"
    >
      <Stack gap="lg" grow className="p-4">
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
      </Stack>
      <SheetFooter>
        <Text size="xs" tone="muted" truncate className="me-auto min-w-0 flex-1">
          {hasChoice ? `${choiceName} · ${providerName(draft.provider)}` : "No voice chosen yet"}
        </Text>
        <DrawerClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DrawerClose>
        <Button variant="primary" disabled={!hasChoice || choices.length === 0} onClick={confirm}>
          {hasChoice ? `Use ${choiceName}` : "Use voice"}
        </Button>
      </SheetFooter>
    </Drawer>
  );
}
