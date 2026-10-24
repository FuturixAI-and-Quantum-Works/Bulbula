import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { getDb, schema } from "@voxai/db";
import { findDefaultWorkspace } from "./default-workspace";
import { serverEnv } from "./env";

/**
 * Authentication and workspace membership.
 *
 * Better Auth owns the user, session, account, and organization tables. Their
 * Drizzle definitions live in `packages/db/src/schema/auth.ts`, derived from the
 * library's own `getAuthTables()` rather than from its documentation.
 *
 * **Changing the plugin list below changes that schema.** A plugin adds columns,
 * and a missing column surfaces as a login that fails at runtime rather than as a
 * type error, so re-derive the file when you touch this array. The note at the top
 * of `auth.ts` says how.
 *
 * The organization plugin is what makes this multi-tenant. A workspace in our
 * schema mirrors an organization here, so membership, roles, and invitations come
 * from the plugin and we only store the workspace's own domain state, such as its
 * timezone.
 */

/** One OAuth provider's credentials, as Better Auth expects them. */
type OAuthCredentials = { clientId: string; clientSecret: string };

/** The social providers this deployment has credentials for. */
type SocialProviderConfig = {
  google?: OAuthCredentials;
  github?: OAuthCredentials;
};

/**
 * The configured social providers.
 *
 * Keys are added only when both halves of a credential pair are present, rather
 * than spread conditionally. A provider present with empty credentials makes
 * Better Auth advertise a sign-in button that fails on redirect, which is worse
 * than not offering it.
 */
function buildSocialProviders(): SocialProviderConfig {
  const env = serverEnv();
  const providers: SocialProviderConfig = {};

  if (env.GOOGLE_CLIENT_ID !== undefined && env.GOOGLE_CLIENT_SECRET !== undefined) {
    providers.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    };
  }

  if (env.GITHUB_CLIENT_ID !== undefined && env.GITHUB_CLIENT_SECRET !== undefined) {
    providers.github = {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
    };
  }

  return providers;
}

function buildAuth() {
  const env = serverEnv();

  return betterAuth({
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema,
    }),

    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.APP_URL,

    emailAndPassword: {
      enabled: true,
      /**
       * Verification is required before a workspace can place calls, not before
       * sign-in. Blocking sign-in on an unverified address means a user who
       * mistyped their email is locked out with no way to fix it, whereas
       * blocking outbound calls is the restriction that actually matters: it is
       * what stops a throwaway account dialling strangers.
       */
      requireEmailVerification: false,
      minPasswordLength: 10,
      /**
       * Longer than the usual 8. A password here guards call recordings and the
       * ability to spend money on telephony, so the extra characters are worth
       * the friction.
       */
      maxPasswordLength: 200,
    },

    socialProviders: buildSocialProviders(),

    session: {
      /**
       * A week, refreshed daily. Long enough that a user working on agents every
       * few days is not signing in constantly, short enough that a stolen cookie
       * expires on its own.
       */
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: true,
        // Five minutes. Every dashboard request reads the session, and hitting
        // the database each time adds a query to page loads that otherwise need
        // none. Short enough that a revoked session stops working promptly.
        maxAge: 60 * 5,
      },
    },

    databaseHooks: {
      session: {
        create: {
          /**
           * Open a new session in the workspace the user already has.
           *
           * Better Auth starts every session with no active organization, and
           * a returning user signing in on a new device used to be sent to
           * onboarding and make a duplicate workspace. Choosing here, as the row
           * is written, means every page sees a workspace from the first
           * request. `requireWorkspace` repeats the choice for sessions this
           * hook never saw, such as ones created before it existed.
           */
          before: async (session) => {
            if (session.activeOrganizationId) {
              return;
            }
            const fallback = await findDefaultWorkspace(getDb(), session.userId);
            if (fallback === null) {
              return;
            }
            return { data: { ...session, activeOrganizationId: fallback.organizationId } };
          },
        },
      },
    },

    account: {
      accountLinking: {
        // Links a Google or GitHub sign-in to an existing password account with
        // the same verified address, rather than creating a second account. The
        // alternative is a user who cannot find their agents because they signed
        // in a different way than last time.
        enabled: true,
        trustedProviders: ["google", "github"],
      },
    },

    advanced: {
      database: {
        /**
         * Resolve a session with one relational query instead of several
         * sequential ones.
         *
         * This depends on the `relations()` declarations at the foot of
         * `packages/db/src/schema/auth.ts`, and the dependency is hard rather than
         * an optimisation: the adapter takes Drizzle's relational path here, which
         * throws for a table with no declared relations rather than falling back.
         * Those declarations were missing while this was already true, and the
         * result was that creating an organization failed with a 500. If this stays
         * on, that file's relations have to stay in place — see its note for why the
         * relation *names* are also load-bearing.
         */
        joins: true,
      },
    },

    plugins: [
      organization({
        /**
         * A user can belong to several workspaces (an agency running campaigns
         * for clients) but rarely many, and a low cap keeps an accidental script
         * from creating hundreds.
         */
        organizationLimit: 20,
        membershipLimit: 100,
        creatorRole: "owner",
        invitationExpiresIn: 60 * 60 * 24 * 7,
      }),
      // Must be last. It reads the response the other plugins produced in order
      // to set cookies through Next's API, so anything after it would not have
      // its cookies applied.
      nextCookies(),
    ],
  });
}

/**
 * Cached per process. Building this opens a database pool and compiles the plugin
 * chain, and Next would otherwise redo both on every hot reload until Postgres
 * refuses connections.
 */
// SAFETY: `globalThis` is intentionally being given one extra property, which is
// the standard way to survive Next's hot reload. Declared as possibly undefined
// rather than optional because it is read before it is ever assigned.
const globalForAuth = globalThis as typeof globalThis & {
  voxaiAuth: ReturnType<typeof buildAuth> | undefined;
};

export function getAuth(): ReturnType<typeof buildAuth> {
  const existing = globalForAuth.voxaiAuth;
  if (existing !== undefined) {
    return existing;
  }
  const instance = buildAuth();
  globalForAuth.voxaiAuth = instance;
  return instance;
}

export type Auth = ReturnType<typeof buildAuth>;
