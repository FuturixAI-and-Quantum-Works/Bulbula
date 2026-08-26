"use client";

import { createAuthClient } from "better-auth/react";
import { organizationClient } from "better-auth/client/plugins";

/**
 * The browser-side auth client.
 *
 * No base URL is passed. Better Auth defaults to the current origin, which is
 * what we want across localhost, Render preview environments, and production
 * without three different builds. Hardcoding one would break preview deploys,
 * where the origin is generated per pull request.
 *
 * The organization plugin has to be listed here as well as on the server. The
 * client is typed from its plugin list, so omitting it means
 * `authClient.organization` does not exist at compile time even though the
 * endpoints are live.
 */

export const authClient = createAuthClient({
  plugins: [organizationClient()],
});

/**
 * `requestPasswordReset` rather than `forgetPassword`. Both names exist in the
 * package, but only this one is on the typed React client; the older name is kept
 * for backward compatibility and is not exposed here.
 */
export const {
  signIn,
  signUp,
  signOut,
  useSession,
  requestPasswordReset,
  resetPassword,
  organization,
} = authClient;
