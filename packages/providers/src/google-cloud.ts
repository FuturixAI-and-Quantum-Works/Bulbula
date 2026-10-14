import { appError, err, ok, type AppError, type ErrorCode, type Result } from "@voxai/core";
import { z } from "zod";
import type { Credentials } from "./types";

/**
 * What the Google Speech-to-Text and Text-to-Speech adapters share: the service
 * account, the seam over a gRPC duplex stream, gRPC errors, and an event channel.
 *
 * Both adapters go through Google's official clients because streaming recognition
 * and streaming synthesis exist over gRPC only, and the clients also perform the
 * service-account token exchange.
 */

export const GOOGLE_PROVIDER_ID = "google";

// ----------------------------------------------------------- service account

const serviceAccountSchema = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
  project_id: z.string().min(1),
});

export type ServiceAccount = {
  readonly clientEmail: string;
  readonly privateKey: string;
  readonly projectId: string;
};

function invalidServiceAccount(message: string): AppError {
  return appError("credential_missing", message, {
    details: { provider: GOOGLE_PROVIDER_ID, field: "serviceAccountJson" },
    retryable: false,
  });
}

/**
 * Reads the service account key file stored as `serviceAccountJson`.
 *
 * The messages name the missing fields and never quote the value, since the value
 * holds a private key.
 */
export function parseServiceAccount(credentials: Credentials): Result<ServiceAccount> {
  const raw = credentials["serviceAccountJson"];
  if (raw === undefined || raw.trim() === "") {
    return err(
      invalidServiceAccount(
        "Google needs a service account JSON key before it can be used. Add it in Connections.",
      ),
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return err(
      invalidServiceAccount(
        "The Google service account key is not valid JSON. Paste the whole key file downloaded from the Google Cloud console.",
      ),
    );
  }

  const parsed = serviceAccountSchema.safeParse(json);
  if (!parsed.success) {
    const missing = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "")))]
      .filter((field) => field !== "")
      .join(", ");
    return err(
      invalidServiceAccount(
        `The Google service account key is missing ${missing === "" ? "its fields" : missing}. Create a new JSON key for the service account and paste the whole file.`,
      ),
    );
  }

  return ok({
    clientEmail: parsed.data.client_email,
    privateKey: parsed.data.private_key,
    projectId: parsed.data.project_id,
  });
}

/** The options both Google clients are constructed with. */
export function clientOptions(account: ServiceAccount, apiEndpoint?: string) {
  const options = {
    credentials: { client_email: account.clientEmail, private_key: account.privateKey },
    projectId: account.projectId,
  };
  return apiEndpoint === undefined ? options : { ...options, apiEndpoint };
}

// ---------------------------------------------------------------- the seam

/**
 * One bidirectional gRPC call, reduced to what the adapters use.
 *
 * A seam rather than the client's `Duplex`, so the adapters can be driven by a fake
 * stream in tests. `responses` ends when the call ends and throws when it fails.
 */
export type GrpcStream<Request> = {
  readonly write: (request: Request) => void;
  /** Half-closes the call: no more requests, but responses keep arriving. */
  readonly end: () => void;
  /** Abandons the call. `responses` then ends without reporting an error. */
  readonly cancel: () => void;
  readonly responses: AsyncIterable<unknown>;
};

/**
 * The members of google-gax's `CancellableStream` this module uses, stated
 * structurally because google-gax is the clients' dependency rather than ours.
 */
type CancellableStream<Request> = AsyncIterable<unknown> & {
  readonly writableEnded: boolean;
  readonly destroyed: boolean;
  write(chunk: Request): boolean;
  end(): void;
  cancel(): void;
  on(event: "error", listener: (error: Error) => void): void;
};

/** The client's stream behind the seam. */
export function fromCancellableStream<Request>(
  stream: CancellableStream<Request>,
): GrpcStream<Request> {
  let isCancelled = false;
  // An `error` with no listener crashes the process, and a stream may fail before
  // anything iterates it. The iterator below still receives the error.
  stream.on("error", () => {});

  async function* responses(): AsyncIterable<unknown> {
    try {
      for await (const response of stream) yield response;
    } catch (cause) {
      if (isCancelled || grpcCode(cause) === GRPC_CANCELLED) return;
      throw cause;
    }
  }

  return {
    write(request) {
      if (!stream.writableEnded && !stream.destroyed) stream.write(request);
    },
    end() {
      if (!stream.writableEnded && !stream.destroyed) stream.end();
    },
    cancel() {
      isCancelled = true;
      stream.cancel();
    },
    responses: responses(),
  };
}

// ------------------------------------------------------------------- errors

const GRPC_CANCELLED = 1;

const grpcErrorSchema = z.object({
  code: z.number(),
  details: z.string().optional(),
  message: z.string().optional(),
});

function grpcCode(cause: unknown): number | undefined {
  const parsed = grpcErrorSchema.safeParse(cause);
  return parsed.success ? parsed.data.code : undefined;
}

/** gRPC status codes onto ours, by the same reasoning as `codeForStatus` in `http.ts`. */
function codeForGrpcStatus(code: number | undefined): ErrorCode {
  switch (code) {
    case 7: // PERMISSION_DENIED
    case 16: // UNAUTHENTICATED
      return "credential_missing";
    case 4: // DEADLINE_EXCEEDED
      return "provider_timeout";
    case 8: // RESOURCE_EXHAUSTED
      return "rate_limited";
    default:
      return "provider_error";
  }
}

/**
 * A failed Google call as an `AppError`.
 *
 * gRPC's `details` is Google's own explanation ("Invalid recognizer name"), which is
 * the most useful thing to show. It never carries the request's credentials.
 */
export function grpcError(cause: unknown, service: string): AppError {
  const parsed = grpcErrorSchema.safeParse(cause);
  const code = parsed.success ? parsed.data.code : undefined;
  const detail = parsed.success
    ? (parsed.data.details ?? parsed.data.message ?? "no detail given")
    : cause instanceof Error
      ? cause.message
      : "no detail given";
  const summary = detail.length > 300 ? `${detail.slice(0, 300)}…` : detail;

  return appError(codeForGrpcStatus(code), `Google ${service} failed: ${summary}`, {
    details: { provider: GOOGLE_PROVIDER_ID },
    // UNAVAILABLE and ABORTED are transient; the rest repeat if retried unchanged.
    retryable: code === 14 || code === 10 || code === 4 || code === 8,
    cause,
  });
}

// ----------------------------------------------------------------- durations

export const durationSchema = z
  .object({
    seconds: z.union([z.string(), z.number()]).nullish(),
    nanos: z.number().nullish(),
  })
  .nullish();

/** A protobuf `Duration`, whose `seconds` is a 64-bit integer the client sends as a string. */
export function durationToMs(duration: z.infer<typeof durationSchema>): number | undefined {
  if (duration === null || duration === undefined) return undefined;
  const seconds = Number(duration.seconds ?? 0);
  return Math.round(seconds * 1000 + (duration.nanos ?? 0) / 1_000_000);
}

// ------------------------------------------------------------------ channel

/**
 * A push-to-pull queue, for a session whose events come from more than one gRPC call
 * over its lifetime.
 */
export function eventChannel<Event>() {
  const queue: Event[] = [];
  let isClosed = false;
  let wake: (() => void) | undefined;

  const notify = () => {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };

  async function* iterate(): AsyncIterable<Event> {
    while (true) {
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (isClosed) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }

  return {
    push(event: Event): void {
      if (isClosed) return;
      queue.push(event);
      notify();
    },
    close(): void {
      isClosed = true;
      notify();
    },
    /** Drops the events the consumer has not read yet. */
    clear(): void {
      queue.length = 0;
    },
    get isClosed(): boolean {
      return isClosed;
    },
    events: iterate(),
  };
}
