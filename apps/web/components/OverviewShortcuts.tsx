import Link from "next/link";
import {
  Megaphone01Icon,
  PlusSignIcon,
  TelephoneIcon,
  VoiceIcon,
} from "@hugeicons/core-free-icons";
import { Card, Icon, Row, Stack, Text, TextLink, type IconSvgElement } from "@voxai/ui";
import type { Route } from "next";

/**
 * The four things people come to the home page to start: make an agent, talk to one,
 * call a list of people, or put an agent on a number. One line each, so the page says
 * what the product does as much as it offers a shortcut.
 */

type Shortcut = {
  readonly href: Route;
  readonly title: string;
  readonly description: string;
  readonly icon: IconSvgElement;
};

const SHORTCUTS = [
  {
    href: "/agents/new",
    title: "Create an agent",
    description: "From a template, in four steps.",
    icon: PlusSignIcon,
  },
  {
    href: "/agents",
    title: "Talk to an agent",
    description: "Try one in your browser.",
    icon: VoiceIcon,
  },
  {
    href: "/campaigns/new",
    title: "Start a campaign",
    description: "Call a list of people.",
    icon: Megaphone01Icon,
  },
  {
    href: "/numbers",
    title: "Answer on a number",
    description: "Pick which agent picks up.",
    icon: TelephoneIcon,
  },
] as const satisfies readonly Shortcut[];

export function OverviewShortcuts() {
  return (
    <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
      {SHORTCUTS.map((shortcut) => (
        <Card key={shortcut.href} padding="md">
          <Row gap="md" align="start" wrap={false}>
            <Text as="span" tone="accent">
              <Icon icon={shortcut.icon} size="lg" />
            </Text>
            <Stack gap="xs" className="min-w-0">
              <Text as="span" size="sm" weight="medium">
                <TextLink as={Link} href={shortcut.href}>
                  {shortcut.title}
                </TextLink>
              </Text>
              <Text as="span" size="xs" tone="muted">
                {shortcut.description}
              </Text>
            </Stack>
          </Row>
        </Card>
      ))}
    </Row>
  );
}
