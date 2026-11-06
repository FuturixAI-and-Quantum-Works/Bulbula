"use client";

import { Settings02Icon } from "@hugeicons/core-free-icons";
import type { AgentConfig } from "@voxai/core";
import { Badge, Button, Card, Icon, Row, Stack, Text } from "@voxai/ui";
import { totalChangedCount } from "../../lib/advanced-settings";

/**
 * The one line that stands for the other seventy settings: how many differ from the defaults,
 * and a button that opens them.
 *
 * The count is against the defaults rather than the saved version, so it answers "have I
 * tuned this agent" and stays put while someone edits. A refused field in the sheet is
 * flagged here too, since the sheet is shut and the error would otherwise be out of sight.
 */

export type AdvancedRowProps = {
  config: AgentConfig;
  hasError: boolean;
  onOpen: () => void;
};

export function AdvancedRow({ config, hasError, onOpen }: AdvancedRowProps) {
  const changed = totalChangedCount(config);

  return (
    <Card padding="md" tone={hasError ? "danger" : "default"}>
      <Row gap="md" align="center" justify="between">
        <Row gap="md" align="center" className="min-w-0 flex-1">
          <Icon icon={Settings02Icon} size="md" />
          <Stack gap="xs" className="min-w-0">
            <Row gap="sm" align="center">
              <Text as="span" size="md" weight="semibold">
                Advanced settings
              </Text>
              {hasError ? (
                <Badge size="sm" tone="danger">
                  Needs attention
                </Badge>
              ) : changed > 0 ? (
                <Badge size="sm" tone="accent">
                  {changed === 1 ? "1 changed" : `${changed} changed`}
                </Badge>
              ) : null}
            </Row>
            <Text size="sm" tone="muted">
              Interruptions, silence, call limits, recording and the rest. The defaults suit most
              agents.
            </Text>
          </Stack>
        </Row>
        <Button variant="secondary" size="md" onClick={onOpen}>
          Open
        </Button>
      </Row>
    </Card>
  );
}
