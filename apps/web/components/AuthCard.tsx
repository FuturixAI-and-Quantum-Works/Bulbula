import { Card, Heading, PageBody, Stack, Text } from "@voxai/ui";

/**
 * The frame the sign-in, sign-up, and onboarding screens share.
 *
 * These three sit outside the dashboard shell — there is no workspace to put a
 * sidebar around yet — so they need their own centered layout, and one copy of it
 * rather than three. It lives in the app rather than in `@voxai/ui` because the
 * product wordmark is in it, and a primitive that says "VoxAI" is not a primitive.
 */

export type AuthCardProps = {
  title: string;
  /** One line saying what this screen is for, under the title. */
  description?: string;
  children: React.ReactNode;
  /** A link below the card: "already have an account", "back to sign in". */
  footer?: React.ReactNode;
};

export function AuthCard({ title, description, children, footer }: AuthCardProps) {
  return (
    // `min-h-dvh` with centering, rather than the dashboard's fixed-height frame:
    // there is no sidebar to hold in place here, and a short form should sit in the
    // middle of the viewport rather than at the top of it.
    <Stack align="center" justify="center" className="min-h-dvh">
      <PageBody className="max-w-(--container-form)">
        <Stack gap="xl">
          <Stack gap="xs" align="center">
            {/* The wordmark, as the page's `h1` on a screen that has no other. */}
            <Heading level={1} size="md">
              VoxAI
            </Heading>
            <Text size="xs" tone="subtle">
              Voice agents that answer and place real calls
            </Text>
          </Stack>

          <Card padding="lg" elevation="medium">
            <Stack gap="lg">
              <Stack gap="xs">
                {/*
                  `h2`, because the wordmark above is the `h1`. The visual size is
                  chosen for the layout and the level for the outline, which is
                  exactly the split `Heading` keeps as two props.
                */}
                <Heading level={2} size="sm">
                  {title}
                </Heading>
                {description === undefined ? null : (
                  <Text size="sm" tone="muted">
                    {description}
                  </Text>
                )}
              </Stack>

              {children}
            </Stack>
          </Card>

          {footer === undefined ? null : (
            <Stack gap="none" align="center">
              {footer}
            </Stack>
          )}
        </Stack>
      </PageBody>
    </Stack>
  );
}
