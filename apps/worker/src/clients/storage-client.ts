import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { appError, err, ok, type Result } from "@voxai/core";
import type { WorkerEnv } from "../config/env";

/**
 * Object storage for recordings and knowledge base uploads.
 *
 * S3 or an S3-compatible service — `render.yaml` notes Render has no object storage
 * product, so this is AWS or R2. The only reason this wrapper exists rather than the
 * SDK being used directly is the two things every call site would otherwise repeat:
 * turning a thrown SDK error into a `Result`, and never letting the credentials reach
 * an error message.
 *
 * ## The credentials are never in an error
 *
 * The SDK's errors carry a `$metadata` and sometimes the request itself. Nothing from a
 * caught exception is interpolated into a message here — only the bucket, the key, and
 * the error's `name`. A `SignatureDoesNotMatch` that helpfully quoted the string it
 * signed would put the access key id into a log line.
 */

export type StorageClient = {
  /** Uploads bytes at a deterministic key. Overwrites, which is what makes it idempotent. */
  readonly put: (params: {
    readonly key: string;
    readonly body: Uint8Array;
    readonly contentType: string;
  }) => Promise<Result<{ readonly key: string; readonly byteSize: number }>>;

  /** Reads an object back. For re-ingesting an uploaded knowledge source. */
  readonly get: (
    key: string,
  ) => Promise<Result<{ readonly bytes: Uint8Array; readonly contentType: string | null }>>;

  readonly bucket: string;
};

/**
 * Builds a client, or reports what is missing.
 *
 * A `Result` rather than a throw so a service whose storage is unconfigured — the cron,
 * which has no S3 variables in `render.yaml` — can start and simply not run storage
 * jobs, instead of crash-looping.
 */
export function createStorageClient(env: WorkerEnv): Result<StorageClient> {
  const bucket = env.S3_BUCKET;
  const accessKeyId = env.S3_ACCESS_KEY_ID;
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY;

  if (bucket === undefined || accessKeyId === undefined || secretAccessKey === undefined) {
    return err(
      appError(
        "credential_missing",
        "Object storage is not configured. Set S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY.",
        {
          // Field names, never values. Which ones are absent is the useful part and is
          // safe to log.
          details: {
            hasBucket: bucket !== undefined,
            hasAccessKeyId: accessKeyId !== undefined,
            hasSecretAccessKey: secretAccessKey !== undefined,
          },
          retryable: false,
        },
      ),
    );
  }

  // Built by assignment rather than with a conditional spread. R2 and MinIO need an
  // explicit endpoint and real S3 must not have one, and the SDK treats an explicit
  // `endpoint: undefined` differently from an absent key — so the property has to be
  // genuinely missing, which only assignment achieves under
  // `exactOptionalPropertyTypes`.
  const config: S3ClientConfig = {
    region: env.S3_REGION,
    credentials: { accessKeyId, secretAccessKey },
  };
  if (env.S3_ENDPOINT !== undefined) {
    config.endpoint = env.S3_ENDPOINT;
    // R2 does not support virtual-hosted-style addressing on a custom endpoint.
    config.forcePathStyle = true;
  }

  const client = new S3Client(config);

  return ok({
    bucket,

    async put(params): Promise<Result<{ readonly key: string; readonly byteSize: number }>> {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: params.key,
            Body: params.body,
            ContentType: params.contentType,
          }),
        );
        return ok({ key: params.key, byteSize: params.body.byteLength });
      } catch (cause) {
        return err(
          appError("internal", `Could not store the object at ${params.key}.`, {
            details: { bucket, key: params.key, ...errorName(cause) },
            // Storage failures are overwhelmingly transient — throttling, a network
            // blip. A genuinely permanent one (bad credentials) exhausts the job's
            // attempts and dead-letters, which is visible.
            retryable: true,
            cause,
          }),
        );
      }
    },

    async get(
      key,
    ): Promise<Result<{ readonly bytes: Uint8Array; readonly contentType: string | null }>> {
      try {
        const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (response.Body === undefined) {
          return err(
            appError("not_found", `The object at ${key} has no content.`, {
              details: { bucket, key },
              retryable: false,
            }),
          );
        }
        const bytes = await response.Body.transformToByteArray();
        return ok({ bytes, contentType: response.ContentType ?? null });
      } catch (cause) {
        return err(
          appError("internal", `Could not read the object at ${key}.`, {
            details: { bucket, key, ...errorName(cause) },
            retryable: true,
            cause,
          }),
        );
      }
    },
  });
}

/**
 * The error's class name, and nothing else from it.
 *
 * `NoSuchKey` or `AccessDenied` is the one genuinely useful field on an SDK error and
 * is safe. Everything else on the object can carry the signed request.
 */
function errorName(cause: unknown): Readonly<Record<string, string>> {
  return cause instanceof Error ? { errorName: cause.name } : {};
}
