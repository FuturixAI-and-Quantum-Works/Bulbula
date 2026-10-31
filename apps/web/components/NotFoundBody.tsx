"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Analytics01Icon,
  ArrowRight01Icon,
  Call02Icon,
  Home01Icon,
  Robot01Icon,
  SmartPhone01Icon,
} from "@hugeicons/core-free-icons";
import {
  Badge,
  ButtonLink,
  Heading,
  Icon,
  Kbd,
  LinkTile,
  Ornament,
  Row,
  Stack,
  Text,
} from "@voxai/ui";

/**
 * The content of a missing page, shared by the dashboard's `not-found.tsx` and the root
 * one.
 *
 * Two files need it because Next renders a route group's `not-found` only for a
 * `notFound()` call made inside the group. A URL that matches no route at all falls
 * through to the root file, which renders without the sidebar. Both show the same
 * words, so a person who mistypes an address sees one page whichever way it failed.
 *
 * It reads the path from the router so the page can say what was asked for. A reader
 * who followed a stale link needs to see the address to know whether the link or the
 * thing behind it is wrong.
 */

const PLACES = [
  {
    href: "/agents",
    title: "Agents",
    description: "Build and edit the voice agents that answer and place your calls.",
    icon: Robot01Icon,
  },
  {
    href: "/calls",
    title: "Calls",
    description: "Every call in this workspace, with its transcript and recording.",
    icon: Call02Icon,
  },
  {
    href: "/numbers",
    title: "Phone numbers",
    description: "The numbers your agents answer on and dial out from.",
    icon: SmartPhone01Icon,
  },
  {
    href: "/analytics",
    title: "Analytics",
    description: "Answer rate, talk time and outcomes over the last weeks.",
    icon: Analytics01Icon,
  },
] as const;

export function NotFoundBody() {
  const pathname = usePathname();
  return (
    <Stack gap="xl" align="center" className="mx-auto w-full max-w-180 text-center">
      <Ornament />
      <Stack gap="md" align="center">
        <Badge>404, not found</Badge>
        <Heading level={1} size="xl">
          We can&rsquo;t find that page
        </Heading>
        <Text tone="muted">
          Nothing lives at <Text as="span" weight="medium">{pathname}</Text>. It may have been
          moved or deleted, or the address may have a typo.
        </Text>
        <Row gap="xs" align="center" justify="center">
          <Text size="sm" tone="muted">
            To look for something, press
          </Text>
          <Kbd>⌘K</Kbd>
          <Text size="sm" tone="muted">
            anywhere in the app.
          </Text>
        </Row>
      </Stack>

      <Row gap="md" justify="center">
        <ButtonLink
          as={Link}
          href="/overview"
          variant="primary"
          size="lg"
          startIcon={<Icon icon={Home01Icon} />}
        >
          Go to Home
        </ButtonLink>
        <ButtonLink
          as={Link}
          href="/agents"
          variant="secondary"
          size="lg"
          endIcon={<Icon icon={ArrowRight01Icon} />}
        >
          Browse agents
        </ButtonLink>
      </Row>

      <Stack gap="md" className="w-full text-start">
        <Text eyebrow size="xs" tone="subtle">
          Or start from one of these
        </Text>
        <Row
          gap="md"
          align="stretch"
          className="grid grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]"
        >
          {PLACES.map((place) => (
            <LinkTile
              key={place.href}
              as={Link}
              href={place.href}
              title={place.title}
              description={place.description}
              icon={<Icon icon={place.icon} />}
            />
          ))}
        </Row>
      </Stack>
    </Stack>
  );
}
