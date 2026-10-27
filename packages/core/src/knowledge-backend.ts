import { z } from "zod";
import type { RunnableKnowledgeProviderId } from "./provider-registry";
import { appError, err, ok, type Result } from "./result";

/**
 * Where a knowledge base keeps its indexed text.
 *
 * `builtin` is the pgvector store, embedded by the base's own `EmbeddingConfig`. The
 * others are hosted services: Bulbula still fetches, extracts and chunks each source, then
 * hands the text over, and the service indexes it and answers searches.
 *
 * Chosen when the base is created and fixed afterwards, for the reason the embedding
 * model is: text indexed in one backend cannot be searched from another, and moving it is
 * a re-index nobody has asked for yet.
 *
 * Stored as two columns, `knowledge_base.backend` (the `provider`) and
 * `backend_settings` (every other field of the variant), and parsed back into this union
 * wherever a row is read, by `parseKnowledgeBackend`.
 */

/** `A` when it is exactly `B`, otherwise `never`. */
type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? A : never) : never;

const externalIds = ["cloudflare-ai-search", "supermemory", "mem0"] as const;

/**
 * The hosted backends: exactly the catalogue's runnable knowledge providers, and exactly
 * the external variants of `knowledgeBackendSchema`. A runnable provider with no backend,
 * a backend whose provider is missing or not runnable, or a schema variant missing here
 * turns the element type into `never` and fails typecheck on this line.
 */
export const externalKnowledgeBackendIds: readonly Exactly<
  Exactly<(typeof externalIds)[number], RunnableKnowledgeProviderId>,
  ExternalKnowledgeBackend["provider"]
>[] = externalIds;

export const knowledgeBackendIds = ["builtin", ...externalKnowledgeBackendIds] as const;
export type KnowledgeBackendId = (typeof knowledgeBackendIds)[number];

/**
 * A Cloudflare AI Search instance or namespace name. Cloudflare documents instance ids
 * as 1 to 64 lowercase letters, digits, hyphens and underscores, and the name goes into
 * the request path, so anything else is refused here rather than by a 404 mid-ingest.
 */
export const cloudflareNameSchema = z
  .string()
  .trim()
  .min(1, "Enter the instance name.")
  .max(64, "Use 64 characters or fewer.")
  .regex(/^[a-z0-9_-]+$/, "Use lowercase letters, digits, hyphens and underscores.");

export const knowledgeBackendSchema = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("builtin") }),
  z.object({
    provider: z.literal("cloudflare-ai-search"),
    /** Every Cloudflare account has a namespace named `default`. */
    namespace: cloudflareNameSchema.default("default"),
    /**
     * An instance with built-in storage, dedicated to this knowledge base. Dedicated
     * because searches are not filtered to one base: see `cloudflare-ai-search.ts` in
     * `@voxai/providers` for why.
     */
    instance: cloudflareNameSchema,
  }),
  z.object({ provider: z.literal("supermemory") }),
  z.object({ provider: z.literal("mem0") }),
]);

export type KnowledgeBackend = z.infer<typeof knowledgeBackendSchema>;
export type ExternalKnowledgeBackend = Exclude<KnowledgeBackend, { provider: "builtin" }>;

/** The two `knowledge_base` columns a backend is stored in. */
export type KnowledgeBackendColumns = {
  readonly backend: KnowledgeBackendId;
  readonly backendSettings: Record<string, string> | null;
};

/** Splits a backend into the columns it is stored in. The inverse of `parseKnowledgeBackend`. */
export function knowledgeBackendColumns(backend: KnowledgeBackend): KnowledgeBackendColumns {
  switch (backend.provider) {
    case "cloudflare-ai-search":
      return {
        backend: backend.provider,
        backendSettings: { namespace: backend.namespace, instance: backend.instance },
      };
    case "builtin":
    case "supermemory":
    case "mem0":
      return { backend: backend.provider, backendSettings: null };
  }
}

/**
 * Reads a backend back out of its columns.
 *
 * A real boundary: `backend_settings` is JSON, and a row edited by hand or written by an
 * older release can hold anything. The error names no setting's value.
 */
export function parseKnowledgeBackend(columns: {
  readonly backend: string;
  readonly backendSettings: Readonly<Record<string, string>> | null;
}): Result<KnowledgeBackend> {
  const parsed = knowledgeBackendSchema.safeParse({
    ...columns.backendSettings,
    provider: columns.backend,
  });
  if (!parsed.success) {
    return err(
      appError(
        "invalid_state",
        "This knowledge base's storage settings are not valid. Recreate it, or contact support.",
        {
          details: {
            backend: columns.backend,
            fields: parsed.error.issues.map((issue) => issue.path.join(".")).join(", "),
          },
          retryable: false,
        },
      ),
    );
  }
  return ok(parsed.data);
}

/**
 * The name a hosted backend files one knowledge base's documents under.
 *
 * One helper so every adapter scopes identically. `voxai-kb-` plus the base's uuid is 45
 * characters of letters, digits and hyphens, which fits Supermemory's namespace rule
 * (`^[a-zA-Z0-9_:-]+$`, at most 100) and Mem0's `agent_id`.
 */
export function knowledgeScope(knowledgeBaseId: string): string {
  return `voxai-kb-${knowledgeBaseId}`;
}
