"use client";

import { useState } from "react";
import { SparklesIcon } from "@hugeicons/core-free-icons";
import { Button, Icon, IconTile, Row, Stack, Status, Text } from "@voxai/ui";
import { STACK_KINDS, unservedLayers } from "../../lib/stack-layers";
import type { StackSlots } from "../../lib/stack-presets";
import { summarizeStack } from "../../lib/stack-summary";
import { StackSection } from "./StackSection";
import { StackSheet } from "./StackSheet";
import type { ConnectActions } from "./use-connect-provider";

/**
 * The stack as one row: who the agent listens, thinks and speaks with, and a Change button
 * that opens the pickers in a sheet.
 *
 * Most agents never change their stack after the first suggestion, so three picker rows, a
 * preset row and a hint on every visit were a card's worth of controls for a rare choice.
 * When nothing at all is connected the full section stays on the page instead, because then
 * the stack is the thing in the way and connecting a provider is the next step.
 */

export type StackSummaryProps = {
  value: StackSlots;
  onChange: (next: StackSlots) => void;
  connectedProviders: readonly string[];
  language: string;
  /** Stand-ins for the connect sheet's server actions, for the dev preview. */
  actions?: ConnectActions | undefined;
};

export function StackSummary({
  value,
  onChange,
  connectedProviders,
  language,
  actions,
}: StackSummaryProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (unservedLayers(connectedProviders).length === STACK_KINDS.length) {
    return (
      <StackSection
        value={value}
        onChange={onChange}
        connectedProviders={connectedProviders}
        language={language}
        actions={actions}
      />
    );
  }

  const summary = summarizeStack(value, connectedProviders);

  return (
    <>
      <Row gap="md" align="center" wrap={false}>
        <IconTile>
          <Icon icon={SparklesIcon} size="md" />
        </IconTile>
        <Stack gap="none" grow className="min-w-0">
          <Text size="sm" weight="medium">
            Models
          </Text>
          <Text size="sm" tone="subtle">
            {summary.line}
          </Text>
          {summary.problem === null ? null : (
            <Status tone="warning" size="sm">
              {summary.problem}
            </Status>
          )}
        </Stack>
        <Button
          variant="secondary"
          size="sm"
          aria-label="Change models"
          onClick={() => setIsOpen(true)}
        >
          Change
        </Button>
      </Row>

      <StackSheet
        open={isOpen}
        onOpenChange={setIsOpen}
        value={value}
        onChange={onChange}
        connectedProviders={connectedProviders}
        language={language}
        actions={actions}
      />
    </>
  );
}
