import { z } from "zod";

/**
 * Environment configuration, parsed once at module load.
 *
 * Every value the app reads from the environment goes through here, so a missing
 * or malformed variable fails at startup with a message naming the variable,
 * rather than surfacing later as `undefined` in a signature that then fails a
 * provider call with something unhelpful.
 *
 * Split into server and public: the public half is the only part safe to reach a
 * browser, and keeping them apart means a secret cannot be imported into a client
 * component by accident.
 */

const serverSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error"]).default("info"),

  DATABASE_URL: z.string().url(),

  /**
   * Signs session cookies. Long enough that it cannot be brute forced, and
   * rotating it logs every user out, which is the intended emergency behaviour.
   */
  BETTER_AUTH_SECRET: z.string().min(32, "Generate with `openssl rand -base64 32`."),

  /** Public origin. Must match what the browser uses, or OAuth callbacks fail. */
  APP_URL: z.string().url().default("http://localhost:3000"),

  /**
   * Wraps the data keys that encrypt stored provider credentials. Base64, 32
   * bytes. Losing it makes every stored credential unrecoverable, so it belongs
   * in a backup outside the platform.
   */
  CREDENTIAL_ENCRYPTION_KEY: z.string().min(32).optional(),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),

  /**
   * The Google OAuth client a workspace signs in with to connect Google Calendar: a web
   * client in Google Cloud with the Calendar API enabled and
   * `${APP_URL}/api/calendar/google/callback` as an authorised redirect URI. Separate from
   * the sign-in pair above so turning on calendars does not turn on Google sign-in. Without
   * both, Connections says what to set instead of offering the button.
   */
  GOOGLE_CALENDAR_CLIENT_ID: z.string().optional(),
  GOOGLE_CALENDAR_CLIENT_SECRET: z.string().optional(),

  /** Where the engine lives, for placing calls and opening a browser call. */
  ENGINE_INTERNAL_URL: z.string().url().default("http://localhost:3001"),
  /**
   * Bearer token for the engine's internal API, the same value the worker holds. Only the
   * dashboard's server sends it, to create a browser test call; it never reaches the browser.
   */
  ENGINE_INTERNAL_TOKEN: z.string().min(16).optional(),
  /**
   * The engine's public address, registered with carriers as the inbound webhook. A bare
   * hostname is accepted, because that is what Render's `property: host` yields;
   * `telephonyWebhookUrl` adds the scheme.
   */
  PUBLIC_ENGINE_URL: z.string().min(1).default("http://localhost:3001"),

  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Bulbula <noreply@bulbula.local>"),

  /**
   * Lets an MCP server's URL reach private, loopback and link-local addresses when the
   * Tools page connects to it. Off by default, for the reason the worker's copy gives: any
   * workspace admin types that URL. The engine reads its own copy for calls.
   */
  OUTBOUND_ALLOW_PRIVATE_NETWORKS: z
    .enum(["0", "1", "false", "true"])
    .default("0")
    .transform((value) => value === "1" || value === "true"),
});

export type ServerEnv = z.infer<typeof serverSchema>;

let cached: ServerEnv | undefined;

/**
 * The parsed server environment.
 *
 * A function rather than a module-level constant, so importing a type from this
 * file does not throw during a build where the variables are not yet set. Next
 * builds pages in a process that has no runtime secrets, and a top-level parse
 * would fail the build rather than the request.
 */
export function serverEnv(): ServerEnv {
  if (cached !== undefined) {
    return cached;
  }

  const parsed = serverSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("\n  ");
    throw new Error(`Invalid environment configuration:\n  ${missing}`);
  }

  cached = parsed.data;
  return cached;
}

/** Which social sign-in methods are configured. */
export type SocialProviderAvailability = {
  google: boolean;
  github: boolean;
};

/**
 * Whether social sign-in is configured, so the sign-in page can hide a button
 * that would fail on redirect.
 */
export function enabledSocialProviders(): SocialProviderAvailability {
  const env = serverEnv();
  return {
    google: env.GOOGLE_CLIENT_ID !== undefined && env.GOOGLE_CLIENT_SECRET !== undefined,
    github: env.GITHUB_CLIENT_ID !== undefined && env.GITHUB_CLIENT_SECRET !== undefined,
  };
}
