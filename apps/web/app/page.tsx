import { Badge, Card, Heading, Stack, Text } from "@voxai/ui";

/**
 * Placeholder home page, replaced by the real marketing and dashboard pages.
 *
 * Assembled purely from primitives, with no raw elements and no design values of
 * its own: the only classes here position things. That is the convention the rest
 * of the app follows, so this doubles as the smallest example of it.
 */

export default function HomePage() {
  return (
    <Stack as="main" gap="xl" align="center" justify="center" className="min-h-dvh px-4">
      {/* `max-w-(--container-note)`, not `max-w-prose`: Tailwind's own `prose`
          measure is a hardcoded 65ch that ignores the theme. The note measure is
          the right one for a short card of text. */}
      <Card as="section" padding="lg" elevation="medium" className="max-w-(--container-note)">
        <Stack gap="md" align="start">
          <Badge tone="accent" size="sm" pill>
            Setting up
          </Badge>
          <Heading level={1} size="xl">
            VoxAI
          </Heading>
          <Text tone="muted">
            Voice agents that answer and place real phone calls. The design system is wired and the
            dashboard is being built on top of it.
          </Text>
        </Stack>
      </Card>
    </Stack>
  );
}
