"use client";

import Link from "next/link";
import { ButtonLink, Callout, Row, Stack, Status } from "@voxai/ui";
import type { ChecklistItem } from "./checklist";
import { CONNECT_PROVIDER_HREF } from "./ProviderConnectionNote";

/**
 * What a new agent still needs, at the top of the Basics tab.
 *
 * Every item but one is done on the Basics tab itself, below the list, so setting up an
 * agent is working down one page rather than opening nine tabs to see which is missing
 * something. The exception, connecting providers, links to where it is done. A
 * recommendation is shown but does not count against being ready.
 */

export type ReadinessChecklistProps = {
  items: readonly ChecklistItem[];
};

export function ReadinessChecklist({ items }: ReadinessChecklistProps) {
  const left = items.filter((item) => item.isRequired && !item.isDone).length;

  return (
    <Callout
      tone={left === 0 ? "success" : "warning"}
      title={
        left === 0
          ? "Ready to take calls once saved"
          : left === 1
            ? "1 thing left before this agent can take calls"
            : `${left} things left before this agent can take calls`
      }
    >
      <Stack gap="xs">
        {items.map((item) => (
          <Row key={item.id} gap="sm" align="center" justify="between">
            <Status tone={item.isDone ? "success" : item.isRequired ? "warning" : "neutral"}>
              {item.label}
            </Status>
            {item.isDoneElsewhere && !item.isDone ? (
              <ButtonLink as={Link} href={CONNECT_PROVIDER_HREF} variant="ghost" size="sm">
                Connect
              </ButtonLink>
            ) : null}
          </Row>
        ))}
      </Stack>
    </Callout>
  );
}
