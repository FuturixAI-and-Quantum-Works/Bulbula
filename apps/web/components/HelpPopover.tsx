"use client";

import { HelpCircleIcon } from "@hugeicons/core-free-icons";
import { ExternalLink, Icon, IconButton, Kbd, Popover, Row, Stack, Text } from "@voxai/ui";

/**
 * The header's help button.
 *
 * Says the one thing a new person cannot see on the page, that everything is a few
 * keystrokes away through the search, and points at the written docs. It holds no
 * support chat or tour: the product has neither, and a help button that opens an
 * empty promise is worse than none.
 */

/** Where the written docs live: the repository's own `docs` folder. */
const DOCS_URL = "https://github.com/FuturixAI-and-Quantum-Works/Bulbula/tree/main/docs";

export type HelpPopoverProps = {
  /** The key cap for the search shortcut, such as "⌘K". Null until the platform is known. */
  shortcut: string | null;
};

export function HelpPopover({ shortcut }: HelpPopoverProps) {
  return (
    <Popover
      label="Help"
      align="end"
      trigger={
        <IconButton
          label="Help"
          icon={<Icon icon={HelpCircleIcon} size="md" />}
          variant="ghost"
          size="sm"
        />
      }
    >
      <Stack gap="md">
        <Text size="md" weight="medium">
          Find your way around
        </Text>
        <Row gap="sm" align="center" wrap={false}>
          <Kbd>{shortcut ?? "Ctrl K"}</Kbd>
          <Text size="sm" tone="muted">
            Search agents, calls and numbers, or jump to any page, from anywhere.
          </Text>
        </Row>
        <ExternalLink href={DOCS_URL} size="sm">
          Read the docs
        </ExternalLink>
      </Stack>
    </Popover>
  );
}
