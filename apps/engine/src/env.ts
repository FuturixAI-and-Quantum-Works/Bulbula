import { engineOrigin } from "@voxai/providers";
import { z } from "zod";

/**
 * The engine's configuration, parsed once at startup.
 *
 * Parsed rather than read ad hoc, and parsed *eagerly*, because every failure mode
 * here is one the process cannot recover from at request time. A missing
 * `PUBLIC_ENGINE_URL` does not surface as an error — it surfaces as a telephony
 * provider being told to dial `wss://undefined/media/...`, which fails silently at
 * the carrier and looks like a Twilio outage.
 *
 * The secrets are `CREDENTIAL_ENCRYPTION_KEY` and `ENGINE_INTERNAL_TOKEN`, and neither
 * value is compared or derived from outside `secrets.ts`.
 */

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  /**
   * Render assigns the port and expects the service to bind it. Hardcoding a port
   * makes the health check fail with no log line explaining why. The local default is
   * 3001 so the engine and the web app (3000) can both run from one shared `.env`.
   */
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),

  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  /**
   * Our own public origin, which is the one piece of config the engine cannot infer.
   *
   * Telephony providers dial *us*: the media stream URL and the status callback URL
   * we hand them both have to be reachable from the carrier's network, so they must
   * be built from the public origin rather than from the request that happens to be
   * in flight. Behind Render's proxy the inbound `Host` header is right, but for an
   * outbound call there is no inbound request to read it from.
   */
  PUBLIC_ENGINE_URL: z.string().min(1).transform(engineOrigin),

  /**
   * Master key material, used only to derive the engine's own signing keys.
   *
   * Shared with the web app, which needs it to read provider credentials. See
   * `secrets.ts` for why deriving rather than adding two more secrets to the
   * blueprint is the safe version of that reuse.
   */
  CREDENTIAL_ENCRYPTION_KEY: z.string().min(1),

  /**
   * How long the engine keeps serving live calls after SIGTERM.
   *
   * Must stay below `maxShutdownDelaySeconds` in `render.yaml` (240). Render kills
   * the process at that ceiling regardless, so a value above it means transcripts
   * are being flushed when the SIGKILL lands, which is the one outcome draining
   * exists to prevent. 210 leaves half a minute of headroom for the final writes.
   */
  DRAIN_TIMEOUT_SEC: z.coerce.number().int().min(1).max(230).default(210),

  /**
   * Ceiling on concurrent calls this instance accepts.
   *
   * A voice call is not a request: it holds a socket, three provider sessions, and
   * an audio pipeline for minutes. Past a few hundred the event loop latency starts
   * showing up as audible jitter, and the right answer is another instance rather
   * than a fuller one. Refusing the call is better than degrading every call in
   * progress.
   */
  MAX_CONCURRENT_CALLS: z.coerce.number().int().min(1).max(2000).default(200),

  /**
   * The bearer token the worker presents on `POST /calls`.
   *
   * Required in production by `readEnv`, because the engine is a public web service and
   * that endpoint dials a phone number on a workspace's carrier account. Optional elsewhere
   * so a local engine starts without one; then `POST /calls` is open and the engine says so
   * at boot. When it is set, it is enforced in every environment.
   */
  ENGINE_INTERNAL_TOKEN: z.string().min(16).optional(),

  /**
   * The dashboard's origin, which a browser test call's media socket must come from.
   *
   * The media URL is a bearer credential, so the `Origin` check is what stops another site
   * a user visits from opening a test call it somehow learned the URL of. Normalised the way
   * `PUBLIC_ENGINE_URL` is, so Render's bare `host` works, and reduced to scheme, host and
   * port because that is all a browser puts in `Origin`. Unset refuses browser test calls
   * outright rather than accepting any origin.
   */
  WEB_APP_ORIGIN: z
    .string()
    .min(1)
    .transform(engineOrigin)
    .pipe(z.url())
    .transform((url) => new URL(url).origin)
    .optional(),

  /**
   * Browser test calls one workspace may have running at once. Each holds three provider
   * sessions billed to the workspace's own keys, and a dashboard tab left open is the
   * easiest way to leave one running.
   */
  MAX_WEB_CALLS_PER_WORKSPACE: z.coerce.number().int().min(1).max(50).default(2),

  /**
   * Runs every call on canned providers that need no keys: an energy detector for a
   * transcriber, an echo for a model, a tone for a voice. For exercising the whole call path
   * locally. `readEnv` refuses it in production, because a customer's call answered by a
   * stub is a call that silently did nothing.
   */
  ENGINE_STUB_PROVIDERS: z
    .enum(["0", "1", "false", "true"])
    .default("0")
    .transform((value) => value === "1" || value === "true"),

  /**
   * Lets agent HTTP tools reach private, loopback and link-local addresses. Off by
   * default, because any workspace admin writes a tool's URL, a model's arguments can fill
   * it, and the engine can reach internal services and cloud metadata. Turn it on only on
   * a self-hosted install whose tools call services on a private network.
   */
  OUTBOUND_ALLOW_PRIVATE_NETWORKS: z
    .enum(["0", "1", "false", "true"])
    .default("0")
    .transform((value) => value === "1" || value === "true"),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Reads and validates the environment.
 *
 * Throws rather than returning a `Result`, which is the documented exception in
 * `result.ts`: a process that cannot build a reachable stream URL should not finish
 * starting, and crashing at boot is far better than accepting a call and failing
 * halfway through it. Every *runtime* failure in this service is still a value.
 *
 * The Zod message names the offending variables and never their values, so this is
 * safe to let reach a crash log.
 */
export function readEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => issue.path.join("."))
      .filter((path) => path !== "")
      .join(", ");
    throw new Error(`The engine cannot start: check these environment variables: ${fields}`);
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.ENGINE_INTERNAL_TOKEN === undefined) {
    throw new Error("The engine cannot start: ENGINE_INTERNAL_TOKEN is required in production.");
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.ENGINE_STUB_PROVIDERS) {
    throw new Error("The engine cannot start: ENGINE_STUB_PROVIDERS is not allowed in production.");
  }
  return parsed.data;
}
