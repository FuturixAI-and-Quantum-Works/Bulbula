import Link from "next/link";
import { Row, Stack, Text, TextLink } from "@voxai/ui";
import type { Blocker } from "../lib/agent-readiness";

/**
 * What stops an agent taking a call, one line each, every line ending in the link
 * that fixes it.
 *
 * A list, so a screen reader announces how many things are wrong before reading
 * them. The problem is plain text and only the fix is a link: a whole sentence as
 * link text reads as "No voice set" going somewhere, where "Choose a voice" says
 * what will happen.
 */

export type AgentBlockerListProps = {
  blockers: readonly Blocker[];
  /** Names the list for assistive technology, since the row's name sits in another cell. */
  agentName: string;
};

export function AgentBlockerList({ blockers, agentName }: AgentBlockerListProps) {
  if (blockers.length === 0) return null;

  return (
    <Stack
      as="ul"
      gap="xs"
      aria-label={`What blocks ${agentName} from taking calls`}
      className="list-none m-0 p-0"
    >
      {blockers.map((blocker) => (
        <Row as="li" key={blocker.id} gap="sm" align="baseline" wrap={false}>
          <Text as="span" size="xs" tone="warning">
            {blocker.message}
          </Text>
          <Text as="span" size="xs" tone="subtle" aria-hidden="true">
            ·
          </Text>
          <Text as="span" size="xs" weight="medium" className="whitespace-nowrap">
            <TextLink as={Link} href={blocker.href} tone="accent" variant="quiet">
              {blocker.fixLabel}
            </TextLink>
          </Text>
        </Row>
      ))}
    </Stack>
  );
}
