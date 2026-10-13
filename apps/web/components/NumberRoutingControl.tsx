"use client";

import { useTransition } from "react";
import { Select, toast } from "@voxai/ui";
import { setInboundAgent } from "../app/(dashboard)/numbers/actions";

/**
 * Which agent answers calls to one number.
 *
 * A select rather than a form with a save button: binding a number is one value with an
 * immediate effect, so a save step would be a second click for nothing. "No agent" is a
 * real state a number can be in, so it is an option in the list rather than a separate
 * control, and the select always shows what is true.
 */

export type NumberRoutingControlProps = {
  numberId: string;
  /** The number as the user reads it, so each select in the table has its own name. */
  numberLabel: string;
  /** The currently bound agent, or null when inbound calls reach nobody. */
  inboundAgentId: string | null;
  /** The workspace's callable agents. */
  agents: readonly { readonly id: string; readonly name: string }[];
  /** False for a member, who may see the routing but not change it. */
  canAdminister: boolean;
};

/** The sentinel for "no agent", since a select's value is always a string. */
const UNBOUND = "";

export function NumberRoutingControl({
  numberId,
  numberLabel,
  inboundAgentId,
  agents,
  canAdminister,
}: NumberRoutingControlProps) {
  const [isPending, startTransition] = useTransition();

  function handleChange(value: string): void {
    startTransition(async () => {
      const result = await setInboundAgent({
        numberId,
        agentId: value === UNBOUND ? null : value,
      });

      if (result.status === "error") {
        toast.error(result.message);
        return;
      }

      toast.success(
        value === UNBOUND
          ? "Agent removed. Calls to this number won't be answered."
          : "Calls to this number now go to that agent.",
      );
    });
  }

  return (
    <Select
      size="sm"
      aria-label={`Agent that answers ${numberLabel}`}
      value={inboundAgentId ?? UNBOUND}
      disabled={!canAdminister || isPending}
      onChange={(event) => handleChange(event.target.value)}
      wrapperClassName="min-w-48"
    >
      <option value={UNBOUND}>No agent</option>
      {agents.map((agent) => (
        <option key={agent.id} value={agent.id}>
          {agent.name}
        </option>
      ))}
    </Select>
  );
}
