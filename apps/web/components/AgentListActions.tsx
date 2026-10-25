import Link from "next/link";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { ButtonLink, Icon } from "@voxai/ui";

/**
 * The "New agent" button, which opens the setup flow at `/agents/new`.
 *
 * A link rather than a dialog: setup is four steps with a template, a voice and the
 * agent's abilities, which is a page's worth of decisions, and a link can be opened in
 * a new tab or shared.
 */

export type AgentListActionsProps = {
  /**
   * A secondary button instead of the primary one, for the copy inside an empty
   * state where the page header's button is already the primary action.
   */
  variant?: "primary" | "secondary";
  children?: React.ReactNode;
};

export function AgentListActions({ variant = "primary", children }: AgentListActionsProps) {
  return (
    <ButtonLink
      as={Link}
      href="/agents/new"
      variant={variant}
      startIcon={<Icon icon={PlusSignIcon} />}
    >
      {children ?? "New agent"}
    </ButtonLink>
  );
}
