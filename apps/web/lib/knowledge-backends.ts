import type { z } from "zod";
import {
  cloudflareNameSchema,
  findProvider,
  knowledgeBackendSchema,
  knowledgeProviders,
  type KnowledgeBackend,
  type KnowledgeBackendId,
  type Provider,
} from "@voxai/core";

/**
 * What the dashboard says about where a knowledge base is stored, as plain data for the
 * create dialog and the detail page.
 */

/** The name of the built-in store, wherever the dashboard shows it. */
export const BUILTIN_BACKEND_NAME = "Bulbula (built in)";

/** A backend as the create dialog offers it. */
export type KnowledgeBackendOption = {
  readonly id: KnowledgeBackendId;
  readonly name: string;
  /**
   * Whether it can be chosen now: always for the built-in store, and for a hosted one
   * only once the workspace has connected its provider.
   */
  readonly isAvailable: boolean;
};

/** Every backend, built-in first, marked with whether this workspace can choose it. */
export function knowledgeBackendOptions(
  connectedProviderIds: ReadonlySet<string>,
): readonly KnowledgeBackendOption[] {
  return [
    { id: "builtin", name: BUILTIN_BACKEND_NAME, isAvailable: true },
    ...knowledgeProviders
      .filter((provider) => provider.runnable)
      .map((provider): KnowledgeBackendOption => ({
        id: provider.id,
        name: provider.name,
        isAvailable: connectedProviderIds.has(provider.id),
      })),
  ];
}

/** What `createKnowledgeBase` accepts for `backend`, before the schema fills in defaults. */
export type KnowledgeBackendInput = z.input<typeof knowledgeBackendSchema>;

/**
 * The create dialog's choice as the action's `backend`.
 *
 * A blank namespace is left out so the schema's `default` applies: an empty string would
 * be refused, not defaulted. The fields are sent as typed; the schema trims them.
 */
export function knowledgeBackendInput(choice: {
  readonly id: KnowledgeBackendId;
  readonly instance: string;
  readonly namespace: string;
}): KnowledgeBackendInput {
  switch (choice.id) {
    case "cloudflare-ai-search": {
      const namespace = choice.namespace.trim();
      return namespace === ""
        ? { provider: choice.id, instance: choice.instance }
        : { provider: choice.id, namespace, instance: choice.instance };
    }
    case "builtin":
    case "supermemory":
    case "mem0":
      return { provider: choice.id };
  }
}

/** The message under each Cloudflare field, or null when the field is fine as typed. */
export type CloudflareSettingErrors = {
  readonly instance: string | null;
  readonly namespace: string | null;
};

/**
 * Checks the Cloudflare fields against the schema's own rule, so the dialog refuses a
 * bad name as it is typed instead of after a round trip to the action.
 *
 * A blank field is not an error here: a blank instance is simply incomplete, which the
 * dialog already holds Create back for, and a blank namespace means `default`.
 */
export function cloudflareSettingErrors(choice: {
  readonly instance: string;
  readonly namespace: string;
}): CloudflareSettingErrors {
  return {
    instance: nameError(choice.instance),
    namespace: nameError(choice.namespace),
  };
}

function nameError(value: string): string | null {
  if (value.trim() === "") return null;
  const parsed = cloudflareNameSchema.safeParse(value);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "Enter a valid name.");
}

/**
 * Whether a base's backend can take or lose pages now. The built-in store always can; a
 * hosted one needs its provider's credential connected in this workspace.
 */
export function isBackendConnected(
  backend: KnowledgeBackend,
  connectedProviderIds: ReadonlySet<string>,
): boolean {
  return backend.provider === "builtin" || connectedProviderIds.has(backend.provider);
}

/** The store's name, for "Stored in …". */
export function knowledgeBackendName(backend: KnowledgeBackend): string {
  if (backend.provider === "builtin") return BUILTIN_BACKEND_NAME;
  return findProvider("knowledge", backend.provider)?.name ?? backend.provider;
}

/**
 * Whether a base's embedding settings mean anything. Only the built-in store embeds with
 * them; a hosted backend embeds with its own model.
 */
export function usesEmbeddingSettings(backend: KnowledgeBackend): boolean {
  return backend.provider === "builtin";
}

/**
 * Whether a provider's stored credential can authenticate an embeddings request: it has
 * an `apiKey` field, the one the worker sends, and it is not a knowledge store. A
 * Supermemory or Mem0 key has the field but authenticates nothing at an embeddings
 * endpoint.
 */
export function canAuthenticateEmbeddings(provider: Provider): boolean {
  return (
    provider.kind !== "knowledge" && provider.credentials.some((field) => field.key === "apiKey")
  );
}
