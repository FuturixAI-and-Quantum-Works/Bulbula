"use client";

import Link from "next/link";
import { Alert01Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { ButtonLink, Callout, Icon, Row, Status } from "@voxai/ui";
import type { ChecklistItem } from "./checklist";
import { CONNECT_PROVIDER_HREF } from "./ProviderConnectionNote";

/**
 * What a new agent still needs, at the top of the builder.
 *
 * Every item but one is done on the page below the list, so setting up an agent is
 * working down one page rather than opening tabs to see which is missing something. The
 * exception, connecting providers, links to where it is done. A recommendation is shown
 * but does not count against being ready.
 */

export type ReadinessChecklistProps = {
  items: readonly ChecklistItem[];
  /** The agent has been saved, so "ready" means it can take calls now. */
  isSaved: boolean;
};

export function ReadinessChecklist({ items, isSaved }: ReadinessChecklistProps) {
  const left = items.filter((item) => item.isRequired && !item.isDone).length;

  return (
    <Callout
      tone={left === 0 ? "success" : "warning"}
      icon={<Icon icon={left === 0 ? CheckmarkCircle02Icon : Alert01Icon} size="sm" />}
      title={
        left === 0
          ? isSaved
            ? "Ready to take calls"
            : "Ready to take calls once saved"
          : left === 1
            ? "1 thing left before this agent can take calls"
            : `${left} things left before this agent can take calls`
      }
    >
      <Row gap="sm" wrap align="center" className="gap-x-5">
        {items.map((item) => (
          <Row key={item.id} gap="xs" align="center">
            <Status
              size="sm"
              tone={item.isDone ? "success" : item.isRequired ? "warning" : "neutral"}
            >
              {item.label}
            </Status>
            {item.isDoneElsewhere && !item.isDone ? (
              <ButtonLink as={Link} href={CONNECT_PROVIDER_HREF} variant="ghost" size="sm">
                Connect
              </ButtonLink>
            ) : null}
          </Row>
        ))}
      </Row>
    </Callout>
  );
}
