"use client";

import { Badge, Button, Heading, Row, Stack, Status, Text } from "@voxai/ui";
import type { ChecklistItem } from "./checklist";
import type { EditorCardId } from "./editor-places";
import { readinessBadge, saveState } from "./editor-header-state";

/**
 * The top of the editor: the agent's name, whether it is working, where it picks up, and
 * where the draft stands against the saved version.
 *
 * Readiness lives here and nowhere else on the page. When something stops the agent taking a
 * call, the first thing is named with a button that goes to the card where it is fixed, so
 * the person is not left to work out which of the cards is to blame.
 */

export type EditorHeaderProps = {
  /** The name as typed, so the title follows the field. */
  name: string;
  liveVersion: number | null;
  changeCount: number;
  hasRefusal: boolean;
  /** The first required thing still undone, if any. */
  blocker: ChecklistItem | undefined;
  onFix: (card: EditorCardId) => void;
  /** The number and carrier it answers on, such as "Answers +91 80 4711 2233 on Twilio". */
  pickup: string | null;
  /** The overflow menu, at the trailing edge. */
  menu: React.ReactNode;
};

export function EditorHeader({
  name,
  liveVersion,
  changeCount,
  hasRefusal,
  blocker,
  onFix,
  pickup,
  menu,
}: EditorHeaderProps) {
  const badge = readinessBadge(liveVersion, blocker);
  const save = saveState({ liveVersion, changeCount, hasRefusal });

  return (
    // Not wrapping, so the menu stays beside the title instead of dropping under it on a phone.
    <Row as="header" gap="lg" align="start" justify="between" wrap={false} className="w-full">
      <Stack gap="sm" className="min-w-0 flex-1">
        <Heading level={1} size="xl">
          {name.trim() === "" ? "Untitled agent" : name}
        </Heading>
        <Row gap="md" align="center">
          <Badge tone={badge.tone}>{badge.label}</Badge>
          {pickup === null ? null : (
            <Text as="span" size="sm" tone="muted">
              {pickup}
            </Text>
          )}
          <Status tone={save.tone} size="sm">
            {save.label}
          </Status>
        </Row>
        {blocker === undefined ? null : (
          <Row gap="sm" align="center">
            <Text as="span" size="sm" tone="warning">
              {blocker.label}
            </Text>
            <Button variant="secondary" size="sm" onClick={() => onFix(blocker.card)}>
              Fix
            </Button>
          </Row>
        )}
      </Stack>
      <Row gap="sm" align="center" className="ms-auto shrink-0">
        {menu}
      </Row>
    </Row>
  );
}
