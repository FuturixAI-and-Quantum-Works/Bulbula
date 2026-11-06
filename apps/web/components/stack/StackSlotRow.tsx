"use client";

import { PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Button, Icon, MonogramTile, Row, Stack, Status, Text } from "@voxai/ui";
import type { LayerChoice } from "../../lib/agent-setup";
import {
  providerLabel,
  slotStatus,
  STACK_LAYER_COPY,
  type SlotStatus,
  type StackKind,
} from "../../lib/stack-layers";
import { LAYER_GLYPH } from "./layer-glyphs";
import { StackPicker } from "./StackPicker";

/**
 * One layer of the stack as a row: its job, the provider and model it uses, whether that
 * provider is connected, and the Change button.
 *
 * Connection is stated in words as well as colour. A layer that nothing connected can
 * serve has no provider to show, so the row says what is missing and offers Connect in
 * place of Change; with no `onConnect` it only says the layer is not chosen yet, for the
 * empty state whose one Connect button sits below the rows.
 */

export type StackSlotRowProps = {
  kind: StackKind;
  value: LayerChoice;
  connectedProviders: readonly string[];
  /** Some connected provider can serve this layer. */
  isServed: boolean;
  onSelect: (choice: LayerChoice) => void;
  /** Asks for the connect sheet: for one provider, or `null` to list those that serve this layer. */
  onConnect?: (providerId: string | null) => void;
};

const STATUS_WORDS = {
  connected: { tone: "success", text: "Connected" },
  "not-connected": { tone: "warning", text: "Not connected" },
  unavailable: { tone: "warning", text: "Not available" },
} as const satisfies Record<SlotStatus, { tone: "success" | "warning"; text: string }>;

export function StackSlotRow({
  kind,
  value,
  connectedProviders,
  isServed,
  onSelect,
  onConnect,
}: StackSlotRowProps) {
  const copy = STACK_LAYER_COPY[kind];
  const status = slotStatus(kind, value, connectedProviders);
  const words = STATUS_WORDS[status];

  return (
    <Row as="li" gap="lg" align="center" className="py-4">
      <Row gap="md" align="center" wrap={false} className="w-36 shrink-0">
        <Text as="span" tone="subtle">
          <Icon icon={LAYER_GLYPH[kind]} size="md" />
        </Text>
        <Stack gap="none">
          <Text as="span" weight="medium">
            {copy.role}
          </Text>
          <Text as="span" size="xs" tone="subtle">
            {copy.noun}
          </Text>
        </Stack>
      </Row>

      {isServed ? (
        <>
          <Row gap="md" align="center" wrap={false} grow className="basis-56">
            <MonogramTile name={providerLabel(kind, value.provider)} />
            <Text as="span" size="md">
              <Text as="span" weight="medium">
                {providerLabel(kind, value.provider)}
              </Text>
              {value.model === "" ? null : (
                <Text as="span" tone="muted">
                  {" "}
                  · {value.model}
                </Text>
              )}
            </Text>
          </Row>
          <Status tone={words.tone} size="sm">
            {words.text}
          </Status>
          <Row gap="sm" align="center">
            {status === "not-connected" && onConnect !== undefined ? (
              <Button
                variant="secondary"
                size="sm"
                aria-label={`Connect ${providerLabel(kind, value.provider)}`}
                startIcon={<Icon icon={PlugSocketIcon} />}
                onClick={() => onConnect(value.provider)}
              >
                Connect
              </Button>
            ) : null}
            <StackPicker
              kind={kind}
              value={value}
              connectedProviders={connectedProviders}
              onSelect={onSelect}
              onConnect={(providerId) => onConnect?.(providerId)}
            />
          </Row>
        </>
      ) : (
        <>
          <Text as="span" size="sm" tone="muted" className="grow basis-56">
            {onConnect === undefined ? "Not chosen yet" : copy.missing}
          </Text>
          {onConnect === undefined ? null : (
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Connect a ${copy.noun.toLowerCase()} provider`}
              startIcon={<Icon icon={PlugSocketIcon} />}
              onClick={() => onConnect(null)}
            >
              Connect
            </Button>
          )}
        </>
      )}
    </Row>
  );
}
