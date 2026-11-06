"use client";

import { useState } from "react";
import { Button, ChoiceChips, Row, RuleList, Stack, Text } from "@voxai/ui";
import {
  isSameStack,
  STACK_KINDS,
  stackAfterConnecting,
  unservedLayers,
  type StackKind,
} from "../../lib/stack-layers";
import { suggestedStacks, type StackSlots } from "../../lib/stack-presets";
import { ConnectProviderSheet } from "./ConnectProviderSheet";
import { StackNoProviders } from "./StackNoProviders";
import { StackSlotRow } from "./StackSlotRow";
import type { ConnectActions } from "./use-connect-provider";

/**
 * The body of the Stack card: the speech, model and voice an agent uses, with starting
 * points drawn only from the providers the workspace has connected.
 *
 * The parent supplies the card frame and its title. Choosing a preset or a model from a
 * layer's picker calls `onChange`; connecting a provider from the sheet calls it too, with
 * a stack that already uses what was just connected, so the first key fills the card in.
 *
 * `connectedProviders` comes from the server and is refreshed when the sheet saves a key,
 * but that refresh lands after the sheet's own success, so the section also remembers what
 * it connected itself and counts it straight away.
 */

export type StackSectionProps = {
  value: StackSlots;
  onChange: (next: StackSlots) => void;
  connectedProviders: readonly string[];
  language: string;
  /** Stand-ins for the connect sheet's server actions, for the dev preview. */
  actions?: ConnectActions | undefined;
  /** Opens the connect sheet on first render, for the dev preview. */
  startsWithSheetOpen?: boolean | undefined;
};

type SheetRequest = {
  readonly open: boolean;
  readonly providerId: string | null;
  readonly kind: StackKind | null;
};

const CLOSED: SheetRequest = { open: false, providerId: null, kind: null };

export function StackSection({
  value,
  onChange,
  connectedProviders,
  language,
  actions,
  startsWithSheetOpen = false,
}: StackSectionProps) {
  const [justConnected, setJustConnected] = useState<readonly string[]>([]);
  const [sheet, setSheet] = useState<SheetRequest>(
    startsWithSheetOpen ? { ...CLOSED, open: true } : CLOSED,
  );

  const connected = [...new Set([...connectedProviders, ...justConnected])];
  const unserved = unservedLayers(connected);
  const presets = suggestedStacks(connected, language);
  const chosenPreset = presets.find((preset) => isSameStack(preset.slots, value)) ?? null;

  function openSheet(providerId: string | null, kind: StackKind | null): void {
    setSheet({ open: true, providerId, kind });
  }

  function handleConnected(providerId: string): void {
    const nextConnected = [...new Set([...connected, providerId])];
    setJustConnected(nextConnected);
    const next = stackAfterConnecting(value, nextConnected, language, {
      providerId,
      kind: sheet.kind,
    });
    if (!isSameStack(next, value)) onChange(next);
  }

  return (
    <>
      {unserved.length === STACK_KINDS.length ? (
        <StackNoProviders onConnect={() => openSheet(null, null)} />
      ) : (
        <Stack gap="xl">
          {presets.length === 0 ? null : (
            <Stack gap="sm">
              <ChoiceChips
                label="Suggested from your connections"
                options={presets.map((preset) => ({ value: preset.id, label: preset.label }))}
                value={chosenPreset?.id ?? null}
                onChange={(id) => {
                  const preset = presets.find((candidate) => candidate.id === id);
                  if (preset !== undefined) onChange(preset.slots);
                }}
              />
              {chosenPreset === null ? null : (
                <Text size="sm" tone="subtle">
                  {chosenPreset.description}
                </Text>
              )}
            </Stack>
          )}

          <RuleList label="Your agent's speech, model and voice">
            {STACK_KINDS.map((kind) => (
              <StackSlotRow
                key={kind}
                kind={kind}
                value={value[kind]}
                connectedProviders={connected}
                isServed={!unserved.includes(kind)}
                onSelect={(choice) => onChange({ ...value, [kind]: choice })}
                onConnect={(providerId) => openSheet(providerId, kind)}
              />
            ))}
          </RuleList>

          <Row gap="sm" align="center">
            <Text size="sm" tone="subtle">
              More options appear as you connect providers.
            </Text>
            <Button variant="ghost" size="xs" onClick={() => openSheet(null, null)}>
              Add a provider
            </Button>
          </Row>
        </Stack>
      )}

      <ConnectProviderSheet
        open={sheet.open}
        onOpenChange={(open) => setSheet((current) => ({ ...current, open }))}
        providerId={sheet.providerId}
        kind={sheet.kind}
        connectedProviders={connected}
        onConnected={handleConnected}
        actions={actions}
      />
    </>
  );
}
