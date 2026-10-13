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

export type FailureCopy = {
  readonly tone: "warning" | "danger";
  readonly title: string;
  readonly body: string;
  /** A link to the screen that fixes it, when there is one. */
  readonly fix: "provider_settings" | null;
};

/** What to tell the user, in the order they need it: what happened, then what to do. */
export function describeFailure(failure: TestCallFailure): FailureCopy {
  switch (failure.kind) {
    case "microphone_denied":
      return {
        tone: "warning",
        title: "Microphone is blocked",
        body: "Allow microphone access for this site in your browser's address bar or site settings, then try again.",
        fix: null,
      };
    case "microphone_unavailable":
      return {
        tone: "warning",
        title: "No microphone found",
        body: "Connect a microphone, or close any app using it, then try again.",
        fix: null,
      };
    case "provider_not_connected":
      return {
        tone: "warning",
        title: "A provider is not connected",
        body: failure.message,
        fix: "provider_settings",
      };
    case "busy":
      return { tone: "warning", title: "Too many test calls", body: failure.message, fix: null };
    case "engine_unreachable":
      return {
        tone: "danger",
        title: "The voice engine is not responding",
        body: "Check that it is running and that the dashboard can reach it, then try again.",
        fix: null,
      };
    case "engine_error":
      return { tone: "danger", title: "The call did not start", body: failure.message, fix: null };
    case "connection_lost":
      return {
        tone: "danger",
        title: "The connection dropped",
        body: "The link to the engine was lost. Try again.",
        fix: null,
      };
  }
}
