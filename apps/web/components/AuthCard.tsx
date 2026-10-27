import { Box, Heading, Stack, Text, VoiceOrb } from "@voxai/ui";

/**
 * The frame the sign-in, sign-up, onboarding, and invitation screens share.
 *
 * These sit outside the dashboard shell, since there is no workspace to put a sidebar
 * around yet, so they get their own layout and one copy of it. It lives in the app
 * rather than in `@voxai/ui` because the wordmark and the value proposition are in it,
 * and a primitive that says "Bulbula" is not a primitive.
 *
 * Two panes on a wide screen. The form pane comes first in the document, so the page's
 * `h1` is the first heading a screen reader meets, and `order-first` puts the brand pane
 * on the left on a wide screen. On a phone it is a short banner above the form, without
 * the orb, which would push the form below the fold.
 *
 * The orb is the one violet object on these screens. It is the product's voice, and
 * putting it here, before anyone has signed in, is what makes the first impression
 * "voice" rather than "form".
 */

export type AuthCardProps = {
  title: string;
  /** One line saying what this screen is for, under the title. */
  description?: string;
  children: React.ReactNode;
  /** A link below the form: "already have an account", "back to sign in". */
  footer?: React.ReactNode;
};

export function AuthCard({ title, description, children, footer }: AuthCardProps) {
  return (
    <Box className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-2 lg:grid-rows-1">
      <Stack
        as="main"
        align="center"
        justify="start"
        className="px-4 py-8 md:px-8 lg:justify-center"
      >
        <Stack gap="xl" className="w-full max-w-(--container-form)">
          <Stack gap="xs">
            <Heading level={1} size="lg">
              {title}
            </Heading>
            {description === undefined ? null : (
              <Text size="sm" tone="muted">
                {description}
              </Text>
            )}
          </Stack>

          {children}

          {footer === undefined ? null : (
            <Stack gap="none" align="start">
              {footer}
            </Stack>
          )}
        </Stack>
      </Stack>

      <Box
        as="aside"
        className="bg-background-sunken border-b border-border-subtle px-4 py-6 order-first lg:border-b-0 lg:border-e lg:px-12 lg:py-12"
      >
        <Stack className="h-full" justify="between" align="start" gap="xl">
          <Text size="md" weight="semibold">
            Bulbula
          </Text>

          <Stack gap="xl" align="start" className="w-full">
            {/* The orb's box includes its glow, so pull it left by the inset to align the sphere with the text. */}
            <Box className="max-lg:hidden -ms-8">
              <VoiceOrb state="talking" size="md" decorative />
            </Box>
            <Heading level={2} size="lg" className="max-w-(--container-note)">
              Open-source voice agents on your own providers.
            </Heading>
          </Stack>

          <Text size="xs" tone="subtle" mono className="max-lg:hidden">
            Apache-2.0. Self-hosted. Your keys, your calls.
          </Text>
        </Stack>
      </Box>
    </Box>
  );
}
