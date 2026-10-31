"use client";

import { GithubIcon, GoogleIcon } from "@hugeicons/core-free-icons";
import { Box, Button, Divider, Icon, Stack } from "@voxai/ui";
import { signIn } from "../lib/auth-client";

/**
 * "Continue with Google / GitHub", for the providers this deployment has credentials for.
 *
 * Renders nothing when neither is configured. The page decides that from
 * `enabledSocialProviders()` on the server, since a provider with no credentials fails
 * on redirect, which is worse than not offering it. Social sign-up and sign-in are the
 * same call: the provider creates the account if it does not exist.
 */

export type SocialSignInButtonsProps = {
  social: { google: boolean; github: boolean };
  /** Where the provider sends the user back to. */
  callbackURL: string;
  disabled?: boolean;
};

export function SocialSignInButtons({
  social,
  callbackURL,
  disabled = false,
}: SocialSignInButtonsProps) {
  if (!social.google && !social.github) {
    return null;
  }

  return (
    <Stack gap="lg">
      <Divider label="or continue with" subtle />
      {/* One column per provider, equal width: a lone button fills the row, two split it. */}
      <Box className="grid gap-2 sm:grid-flow-col sm:auto-cols-fr">
        {social.google ? (
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            disabled={disabled}
            startIcon={<Icon icon={GoogleIcon} />}
            // A full-page redirect to the provider: nothing to await, the browser leaves.
            onClick={() => void signIn.social({ provider: "google", callbackURL })}
          >
            Google
          </Button>
        ) : null}
        {social.github ? (
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            disabled={disabled}
            startIcon={<Icon icon={GithubIcon} />}
            onClick={() => void signIn.social({ provider: "github", callbackURL })}
          >
            GitHub
          </Button>
        ) : null}
      </Box>
    </Stack>
  );
}
