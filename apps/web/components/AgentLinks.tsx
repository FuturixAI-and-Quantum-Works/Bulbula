import { Fragment } from "react";
import Link from "next/link";
import { TextLink } from "@voxai/ui";

/**
 * Agent names as links, in a sentence: "A", "A and B", "A, B and C".
 *
 * Each name goes to its agent's page, since "which agents use this" is nearly always
 * followed by "show me that one". With none it says so, so the sentence around it still
 * reads.
 */

export type AgentLinksProps = {
  agents: readonly { readonly id: string; readonly name: string }[];
};

export function AgentLinks({ agents }: AgentLinksProps) {
  if (agents.length === 0) return "No agent yet";
  return agents.map((agent, index) => (
    <Fragment key={agent.id}>
      {index === 0 ? "" : index === agents.length - 1 ? " and " : ", "}
      <TextLink as={Link} href={`/agents/${agent.id}`} tone="accent">
        {agent.name}
      </TextLink>
    </Fragment>
  ));
}
