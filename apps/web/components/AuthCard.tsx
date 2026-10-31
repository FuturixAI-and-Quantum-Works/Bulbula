import Link from "next/link";
import { Aura, Box, Heading, Logo, Stack, Text, TextLink } from "@voxai/ui";

/**
 * The frame the sign-in, sign-up, onboarding, and invitation screens share.
 *
 * These sit outside the dashboard shell, since there is no workspace to put a sidebar
 * around yet, so they get their own layout and one copy of it. It lives in the app
 * rather than in `@voxai/ui` because the logo link, the tagline and the routes are in
 * it, and a primitive that knows about Bulbula is not a primitive.
 *
 * Two panes on a wide screen: the aura panel on the left, the form on the right. The form
 * pane comes first in the document, so the page's `h1` is the first heading a screen
 * reader meets, and `order-first` puts the panel on the left. On a phone the panel is a
 * short banner below the form, reduced to its tagline, because a sample call would push
 * the form down the page and the logo is what a phone should show first.
 *
 * The aura is reserved for voice moments, and a sign-in screen is the first one a person
 * sees: before they have typed a character the product is already talking. What the panel
 * holds above the tagline is the caller's, since sign-in shows a call, sign-up shows the
 * steps ahead, and onboarding shows what the workspace will look like.
 */

export type AuthTagline = {
  line: string;
  /** A second, quieter line in the data face under the tagline. */
  note?: string;
};

const OPEN_SOURCE_TAGLINE = {
  line: "Open-source voice agents on your own providers.",
  note: "Apache-2.0. Self-hosted. Your keys, your calls.",
} satisfies AuthTagline;

export type AuthCardProps = {
  title: string;
  /** One or two sentences saying what this screen is for, under the title. */
  description?: React.ReactNode;
  /** Above the title: a status badge, or a small label naming the kind of screen. */
  lead?: React.ReactNode;
  children: React.ReactNode;
  /** A link below the form: "already have an account", "back to sign in". */
  footer?: React.ReactNode;
  /** What the aura panel shows above its tagline. Hidden on a phone. */
  aside: React.ReactNode;
  /** Names the panel for assistive technology. */
  asideLabel: string;
  tagline?: AuthTagline;
  /** The invitation's details need a little more room than a form does. */
  width?: "auth" | "invite";
};

const columnWidth = {
  auth: "max-w-(--container-auth)",
  invite: "max-w-(--container-invite)",
} satisfies Record<NonNullable<AuthCardProps["width"]>, string>;

export function AuthCard({
  title,
  description,
  lead,
  children,
  footer,
  aside,
  asideLabel,
  tagline = OPEN_SOURCE_TAGLINE,
  width = "auth",
}: AuthCardProps) {
  return (
    <Box className="grid min-h-dvh grid-rows-[1fr_auto] lg:grid-cols-2 lg:grid-rows-1">
      <Stack
        as="main"
        align="center"
        justify="start"
        className="px-4 py-8 md:px-6 lg:justify-center"
      >
        <Stack gap="xxl" className={`w-full ${columnWidth[width]}`}>
          <TextLink as={Link} href="/" aria-label="Bulbula home" className="block w-fit">
            <Logo size="xl" decorative />
          </TextLink>

          <Stack gap="sm" align="start">
            {lead}
            <Heading level={1} size="xl">
              {title}
            </Heading>
            {description === undefined ? null : (
              <Text tone="muted" className="self-stretch">
                {description}
              </Text>
            )}
          </Stack>

          {children}

          {footer === undefined ? null : (
            <Text size="sm" tone="muted">
              {footer}
            </Text>
          )}
        </Stack>
      </Stack>

      <Box as="aside" aria-label={asideLabel} className="flex p-3 lg:order-first lg:p-4">
        <Aura framed className="flex grow flex-col">
          <Stack
            align="center"
            justify="between"
            gap="xl"
            className="grow px-6 py-6 lg:px-10 lg:pb-8 lg:pt-12"
          >
            <Box className="w-full max-w-(--container-aside) max-md:hidden">{aside}</Box>

            <Stack gap="md" className="w-full max-w-(--container-aside)">
              <Heading level={2} size="lg" className="max-w-(--container-tagline)">
                {tagline.line}
              </Heading>
              {tagline.note === undefined ? null : (
                <Text mono size="xs" tone="subtle">
                  {tagline.note}
                </Text>
              )}
            </Stack>
          </Stack>
        </Aura>
      </Box>
    </Box>
  );
}
