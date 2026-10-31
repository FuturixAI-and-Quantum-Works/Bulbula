import Link from "next/link";
import { Mic01Icon } from "@hugeicons/core-free-icons";
import { Box, Icon, IconButton, IconLink, Tooltip } from "@voxai/ui";
import type { AgentStatus } from "../lib/agent-list";

/**
 * The row's test-call action: a link to the builder, where the Talk to agent panel
 * starts a call from the browser.
 *
 * An agent that cannot take a call yet gets the same icon, switched off, with the
 * reason in the tooltip and in the accessible name. A greyed icon with no reason reads
 * as broken or as "you lack permission".
 *
 * The tooltip sits on a wrapper rather than on the button. A disabled button receives
 * no pointer or focus events, so a tooltip attached to it never opens. The wrapper is
 * focusable instead, which is what lets a keyboard user reach the explanation too.
 */

export type AgentTestButtonProps = {
  agentId: string;
  agentName: string;
  status: AgentStatus;
};

const WHY_NOT = {
  draft: "Finish setup first",
  attention: "Fix what needs attention first",
} as const satisfies Record<Exclude<AgentStatus, "live">, string>;

export function AgentTestButton({ agentId, agentName, status }: AgentTestButtonProps) {
  if (status === "live") {
    return (
      <IconLink
        as={Link}
        href={`/agents/${agentId}`}
        label={`Test call ${agentName}`}
        icon={<Icon icon={Mic01Icon} size="md" />}
        variant="ghost"
        size="sm"
      />
    );
  }

  const reason = WHY_NOT[status];
  return (
    <Tooltip content={reason} side="left">
      <Box as="span" role="group" tabIndex={0} aria-label={`Test call ${agentName}. ${reason}`}>
        <IconButton
          label={`Test call ${agentName}`}
          icon={<Icon icon={Mic01Icon} size="md" />}
          variant="ghost"
          size="sm"
          disabled
          tabIndex={-1}
        />
      </Box>
    </Tooltip>
  );
}
