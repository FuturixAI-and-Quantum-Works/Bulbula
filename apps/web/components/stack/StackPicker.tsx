"use client";

import { useState } from "react";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import Link from "next/link";
import { Box, Button, ButtonLink, Icon, PickerPopover, Stack, Text } from "@voxai/ui";
import type { LayerChoice } from "../../lib/agent-setup";
import { pickerView, STACK_LAYER_COPY, type StackKind } from "../../lib/stack-layers";
import { StackPickerGroup } from "./StackPickerGroup";
import { StackPickerOffRow } from "./StackPickerOffRow";

/**
 * The Change button of a stack row and the panel it opens: search, the models of every
 * connected provider, the providers still to connect, and a way to see them all.
 *
 * Only providers Bulbula can run appear, and a provider that is not connected cannot be
 * chosen: its row offers Connect instead, which hands the provider to the caller so the
 * connect sheet can open over the page. The panel closes first, so focus is not left
 * pulled between two overlays.
 */

export type StackPickerProps = {
  kind: StackKind;
  /** What the layer uses now. */
  value: LayerChoice;
  /** Provider ids the workspace has a credential for. */
  connectedProviders: readonly string[];
  onSelect: (choice: LayerChoice) => void;
  onConnect: (providerId: string) => void;
};

export function StackPicker({
  kind,
  value,
  connectedProviders,
  onSelect,
  onConnect,
}: StackPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const copy = STACK_LAYER_COPY[kind];
  const view = pickerView(kind, connectedProviders, query, value);
  const hasResults = view.connected.length > 0 || view.notConnected.length > 0;

  function handleOpenChange(next: boolean): void {
    setIsOpen(next);
    if (!next) setQuery("");
  }

  return (
    <PickerPopover
      open={isOpen}
      onOpenChange={handleOpenChange}
      label={copy.pickerTitle}
      searchLabel={`Search ${copy.noun.toLowerCase()} providers and models`}
      searchPlaceholder="Search providers and models"
      query={query}
      onQueryChange={setQuery}
      trigger={
        <Button variant="secondary" size="sm" aria-label={copy.changeLabel}>
          Change
        </Button>
      }
      footer={
        <Box className="p-2">
          <ButtonLink
            as={Link}
            href="/connections"
            variant="ghost"
            fullWidth
            className="justify-between"
            endIcon={<Icon icon={ArrowRight01Icon} />}
          >
            Browse all providers
          </ButtonLink>
        </Box>
      }
    >
      {hasResults ? null : (
        <Text size="sm" tone="muted" className="p-4" role="status">
          Nothing matches that search.
        </Text>
      )}
      {view.connected.length === 0 ? null : (
        <Stack gap="xs">
          <Text eyebrow size="xs" tone="subtle" className="px-2 pt-1">
            Connected
          </Text>
          {view.connected.map((provider) => (
            <StackPickerGroup
              key={provider.id}
              provider={provider}
              value={value}
              onSelect={(choice) => {
                onSelect(choice);
                handleOpenChange(false);
              }}
            />
          ))}
        </Stack>
      )}
      {view.notConnected.length === 0 ? null : (
        <Stack gap="xs" className="pt-3">
          <Text eyebrow size="xs" tone="subtle" className="px-2">
            Not connected
          </Text>
          <Stack
            as="ul"
            gap="none"
            aria-label={`${copy.noun} providers that are not connected`}
            className="m-0 list-none p-0"
          >
            {view.notConnected.map((provider) => (
              <StackPickerOffRow
                key={provider.id}
                provider={provider}
                onConnect={(providerId) => {
                  handleOpenChange(false);
                  onConnect(providerId);
                }}
              />
            ))}
          </Stack>
        </Stack>
      )}
    </PickerPopover>
  );
}
