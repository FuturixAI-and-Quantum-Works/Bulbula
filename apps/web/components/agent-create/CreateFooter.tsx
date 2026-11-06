"use client";

import { useId } from "react";
import Link from "next/link";
import { Button, ButtonLink, Row, Text } from "@voxai/ui";

/**
 * The bottom of the create page: the one action, a way out, and a line under them. The line
 * says why Create is unavailable when it is, and otherwise what to do after creating.
 */

export type CreateFooterProps = {
  /** Why the agent cannot be created, or null when it can. */
  blocker: string | null;
  isCreating: boolean;
};

export function CreateFooter({ blocker, isCreating }: CreateFooterProps) {
  const noteId = useId();
  return (
    <Row gap="lg" align="center" className="border-t border-border-default pt-6">
      <Button
        type="submit"
        variant="primary"
        size="lg"
        loading={isCreating}
        disabled={blocker !== null}
        aria-describedby={noteId}
      >
        Create agent
      </Button>
      <ButtonLink as={Link} href="/agents" variant="ghost" size="lg">
        Cancel
      </ButtonLink>
      <Text id={noteId} size="xs" tone="subtle" className="ms-auto text-pretty">
        {blocker ?? "Add a phone number, tools and knowledge after you create it."}
      </Text>
    </Row>
  );
}
