import Link from "next/link";
import {
  Megaphone01Icon,
  Mic01Icon,
  PlusSignIcon,
  TelephoneIcon,
} from "@hugeicons/core-free-icons";
import { ButtonLink, Icon, Row, Text, type IconSvgElement } from "@voxai/ui";
import type { Route } from "next";

/**
 * The four things people come to the home page to start: make an agent, talk to one,
 * call a list of people, or put an agent on a number. A row of pills under everything
 * else rather than a grid of cards above it, because the page's first job is to say what
 * is happening and a menu of starts is what to reach for once that has been read.
 */

type Shortcut = {
  readonly href: Route;
  readonly label: string;
  readonly icon: IconSvgElement;
};

const SHORTCUTS = [
  { href: "/agents/new", label: "Create an agent", icon: PlusSignIcon },
  { href: "/agents", label: "Talk to an agent", icon: Mic01Icon },
  { href: "/campaigns/new", label: "Start a campaign", icon: Megaphone01Icon },
  { href: "/numbers", label: "Answer on a number", icon: TelephoneIcon },
] as const satisfies readonly Shortcut[];

export function OverviewShortcuts() {
  return (
    <Row gap="md" align="center" as="nav" aria-label="Start something">
      <Text eyebrow size="xs" tone="muted">
        Start something
      </Text>
      {SHORTCUTS.map((shortcut) => (
        <ButtonLink
          key={shortcut.href}
          as={Link}
          href={shortcut.href}
          variant="secondary"
          size="sm"
          startIcon={<Icon icon={shortcut.icon} />}
        >
          {shortcut.label}
        </ButtonLink>
      ))}
    </Row>
  );
}
