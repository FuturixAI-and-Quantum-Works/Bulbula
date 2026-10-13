/**
 * Why a browser test call did not start or did not survive.
 *
 * One union for the whole path, from the engine refusing the call to the microphone being
 * blocked, so the panel switches on `kind` once and TypeScript checks every case is drawn.
 */

/** Failures the server action can report. The browser adds the rest. */
export type StartFailure =
  /** The agent's voice, model or transcriber provider has no working credential. */
  | { readonly kind: "provider_not_connected"; readonly message: string }
  /** Too many test calls are already running in this workspace. */
  | { readonly kind: "busy"; readonly message: string }
  | { readonly kind: "engine_unreachable" }
  /** `message` is written for the user. */
  | { readonly kind: "engine_error"; readonly message: string };

export type TestCallFailure =
  | StartFailure
  | { readonly kind: "microphone_denied" }
  | { readonly kind: "microphone_unavailable" }
  | { readonly kind: "connection_lost" };
