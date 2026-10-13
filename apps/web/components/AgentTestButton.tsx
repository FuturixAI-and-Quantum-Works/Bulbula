import { Mic01Icon } from "@hugeicons/core-free-icons";
import { Box, Button, Icon, Tooltip } from "@voxai/ui";

/**
 * The row-level "Test" action.
 *
 * Disabled until the in-browser test call exists (Track D1), and says so. A greyed
 * button with no reason is the worst version of this: it reads as broken or as
 * "you lack permission".
 *
 * The tooltip sits on a wrapper rather than on the button. A disabled button
 * receives no pointer or focus events, so a tooltip attached to it never opens. The
 * wrapper is focusable instead, which is what lets a keyboard user reach the
 * explanation too.
 */

export type AgentTestButtonProps = {
  agentName: string;
};

export function AgentTestButton({ agentName }: AgentTestButtonProps) {
  return (
    <Tooltip content="Testing from the browser is not available yet." side="left">
      <Box as="span" role="group" tabIndex={0} aria-label={`Test ${agentName}: not available yet`}>
        <Button
          variant="secondary"
          size="sm"
          disabled
          startIcon={<Icon icon={Mic01Icon} size="sm" />}
          tabIndex={-1}
        >
          Test
        </Button>
      </Box>
    </Tooltip>
  );
}
