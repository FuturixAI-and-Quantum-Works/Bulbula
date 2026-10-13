"use client";

import { useTransition } from "react";
import { Select, toast } from "@voxai/ui";
import { setInboundAgent } from "../app/(dashboard)/numbers/actions";

/**
 * Which agent answers calls to one number.
 *
 * ## Why this is a select rather than a form with a save button
 *
 * Binding a number to an agent is a single value with an immediate effect, and there is
 * nothing to compose alongside it — so a save step would be a second click for no
 * benefit. The change is announced by a toast, which is the right use of one: it
 * confirms something that worked and the user can carry on from where they are.
 *
 * ## Why unbinding is an option rather than a separate control
 *
 * "No agent" is a real state a number can be in — `phoneNumber.inboundAgentId` is
 * nullable precisely so archiving an agent leaves the number in the workspace rather
 * than releasing something the customer pays for. Making it a choice in the same list
 * means the control shows the number's actual state instead of hiding one of its
 * values behind a different button.
 */

export type NumberRoutingControlProps = {
  numberId: string;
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
          ? "Number unbound. Inbound calls to it will not reach an agent."
          : "Inbound calls will now reach that agent.",
      );
    });
  }

  return (
    <Select
      size="sm"
      // The number is the row's heading, so the control's own name has to say which
      // number it belongs to — "Agent" repeated down a table names nothing.
      aria-label="Agent that answers this number"
      value={inboundAgentId ?? UNBOUND}
      disabled={!canAdminister || isPending}
      onChange={(event) => handleChange(event.target.value)}
    >
      {/*
        Named for its consequence rather than as "None". A number with no agent is not
        an empty setting, it is a number that rings and reaches nobody.
      */}
      <option value={UNBOUND}>No agent — calls not answered</option>
      {agents.map((agent) => (
        <option key={agent.id} value={agent.id}>
          {agent.name}
        </option>
      ))}
    </Select>
  );
}
