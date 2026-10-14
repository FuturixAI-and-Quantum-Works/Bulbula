"use server";

import { embeddingConfigSchema, knowledgeBackendSchema } from "@voxai/core";
import { runAction } from "../../../lib/action";
import { actionError, firstIssue, type ActionResult } from "../../../lib/action-result";
import {
  addWorkspaceUrlSource,
  createWorkspaceKnowledgeBase,
  deleteWorkspaceSource,
  updateWorkspaceEmbeddingSettings,
  type UpdateEmbeddingSettingsResult,
} from "../../../lib/knowledge-mutations";

/**
 * Knowledge base actions: thin adapters over `lib/knowledge-mutations`, which says how
 * sources are queued for indexing and why only URL sources are accepted.
 */

export type KnowledgeActionResult = ActionResult<{ readonly status: "ok" }>;

export type CreateKnowledgeBaseResult = ActionResult<{
  readonly status: "created";
  readonly knowledgeBaseId: string;
}>;

export type { UpdateEmbeddingSettingsResult } from "../../../lib/knowledge-mutations";

/**
 * Creates an empty knowledge base for sources to be added to.
 *
 * `backend` is a `KnowledgeBackend` (see `@voxai/core`), parsed here because it arrives
 * from the client. Left out, the base is stored built in.
 */
export async function createKnowledgeBase(input: {
  readonly name: string;
  readonly description?: string;
  readonly backend?: unknown;
}): Promise<CreateKnowledgeBaseResult> {
  return runAction(
    {
      role: "admin",
      denied: { status: "error", message: "Only an owner or admin can create a knowledge base." },
    },
    async (context): Promise<CreateKnowledgeBaseResult> => {
      const backend = knowledgeBackendSchema.safeParse(input.backend ?? { provider: "builtin" });
      if (!backend.success) {
        return actionError(
          firstIssue(backend.error.issues, { fallback: "Check the storage settings." }).message,
        );
      }

      const result = await createWorkspaceKnowledgeBase(context.db, {
        workspaceId: context.workspace.id,
        name: input.name,
        description: input.description,
        backend: backend.data,
      });
      if (result.status === "created") context.revalidate("/knowledge");
      return result;
    },
  );
}

/** Adds a URL source to a knowledge base. */
export async function addUrlSource(input: {
  readonly knowledgeBaseId: string;
  readonly url: string;
}): Promise<KnowledgeActionResult> {
  return runAction(
    {
      role: "admin",
      denied: { status: "error", message: "Only an owner or admin can add a source." },
    },
    async (context) => {
      const result = await addWorkspaceUrlSource(context.db, {
        workspaceId: context.workspace.id,
        knowledgeBaseId: input.knowledgeBaseId,
        url: input.url,
      });
      if (result.status === "ok") {
        context.revalidate(`/knowledge/${input.knowledgeBaseId}`);
        context.revalidate("/knowledge");
      }
      return result;
    },
  );
}

/** Changes where and how a knowledge base is embedded. See `updateWorkspaceEmbeddingSettings`. */
export async function updateEmbeddingSettings(input: {
  readonly knowledgeBaseId: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly dimensions: number;
  readonly credentialProvider: string | null;
  readonly confirmReembed: boolean;
}): Promise<UpdateEmbeddingSettingsResult> {
  return runAction(
    {
      role: "admin",
      denied: {
        status: "error",
        message: "Only an owner or admin can change the indexing service.",
      },
    },
    async (context): Promise<UpdateEmbeddingSettingsResult> => {
      const parsed = embeddingConfigSchema.safeParse({
        baseUrl: input.baseUrl,
        model: input.model,
        dimensions: input.dimensions,
        credentialProvider: input.credentialProvider,
      });
      if (!parsed.success) {
        return actionError(
          firstIssue(parsed.error.issues, { fallback: "Check the settings." }).message,
        );
      }

      const result = await updateWorkspaceEmbeddingSettings(context.db, {
        workspaceId: context.workspace.id,
        knowledgeBaseId: input.knowledgeBaseId,
        next: parsed.data,
        confirmReembed: input.confirmReembed,
      });
      if (result.status === "saved") {
        context.revalidate(`/knowledge/${input.knowledgeBaseId}`);
        // A re-embed changes the base's status, which the list shows.
        context.revalidate("/knowledge");
      }
      return result;
    },
  );
}

/** Removes a source and the chunks it contributed. */
export async function deleteSource(input: {
  readonly knowledgeBaseId: string;
  readonly sourceId: string;
}): Promise<KnowledgeActionResult> {
  return runAction(
    {
      role: "admin",
      denied: { status: "error", message: "Only an owner or admin can remove a source." },
    },
    async (context) => {
      const result = await deleteWorkspaceSource(context.db, {
        workspaceId: context.workspace.id,
        knowledgeBaseId: input.knowledgeBaseId,
        sourceId: input.sourceId,
      });
      if (result.status === "ok") {
        context.revalidate(`/knowledge/${input.knowledgeBaseId}`);
        context.revalidate("/knowledge");
      }
      return result;
    },
  );
}
