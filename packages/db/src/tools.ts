import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { appError, err, httpToolSchema, ok, type HttpTool, type Result } from "@voxai/core";
import { getDb } from "./client";
import { credentialHint, decryptCredential, encryptCredential } from "./credentials";
import { isUniqueViolation } from "./errors";
import * as schema from "./schema";

/**
 * Writing and reading a workspace's custom HTTP tools, with their secret header.
 *
 * The same rules as `credentials.ts`: every query is scoped by workspace in its own
 * `where`, the secret is encrypted before it is written, and the listing names its safe
 * columns so the ciphertext is never in scope to leak into a page.
 */

/** A tool's secret header as a form gives it. */
export type ToolSecret = { readonly headerName: string; readonly value: string };

/** What the dashboard edits: the definition without its id, workspace and timestamps. */
export type HttpToolInput = Omit<HttpTool, "id" | "workspaceId" | "createdAt" | "updatedAt">;

/** A tool as the dashboard lists it. Never the secret. */
export type HttpToolSummary = {
  readonly id: string;
  readonly definition: HttpTool;
  readonly enabled: boolean;
  readonly secretHeaderName: string | null;
  readonly secretDisplayHint: string | null;
};

type SecretColumns = {
  readonly secretHeaderName: string | null;
  readonly secretCiphertext: string | null;
  readonly secretIv: string | null;
  readonly secretAuthTag: string | null;
  readonly secretWrappedDataKey: string | null;
  readonly secretKeyVersion: string | null;
  readonly secretDisplayHint: string | null;
};

const NO_SECRET: SecretColumns = {
  secretHeaderName: null,
  secretCiphertext: null,
  secretIv: null,
  secretAuthTag: null,
  secretWrappedDataKey: null,
  secretKeyVersion: null,
  secretDisplayHint: null,
};

function secretColumns(secret: ToolSecret | null): Result<SecretColumns> {
  if (secret === null) return ok(NO_SECRET);
  const encrypted = encryptCredential({ value: secret.value });
  if (!encrypted.ok) return encrypted;
  return ok({
    secretHeaderName: secret.headerName,
    secretCiphertext: encrypted.value.ciphertext,
    secretIv: encrypted.value.iv,
    secretAuthTag: encrypted.value.authTag,
    secretWrappedDataKey: encrypted.value.wrappedDataKey,
    secretKeyVersion: encrypted.value.keyVersion,
    secretDisplayHint: credentialHint(secret.value),
  });
}

function nameTaken(name: string) {
  return appError("invalid_input", `This workspace already has a tool called ${name}.`, {
    details: { field: "name" },
    retryable: false,
  });
}

export async function listHttpTools(params: {
  readonly workspaceId: string;
}): Promise<readonly HttpToolSummary[]> {
  const rows = await getDb()
    .select({
      id: schema.tool.id,
      definition: schema.tool.definition,
      enabled: schema.tool.enabled,
      secretHeaderName: schema.tool.secretHeaderName,
      secretDisplayHint: schema.tool.secretDisplayHint,
    })
    .from(schema.tool)
    .where(and(eq(schema.tool.workspaceId, params.workspaceId), eq(schema.tool.kind, "http")))
    .orderBy(schema.tool.name);

  // A definition that no longer parses is left out rather than breaking the page.
  return rows.flatMap((row) => {
    const parsed = httpToolSchema.safeParse(row.definition);
    return parsed.success ? [{ ...row, definition: parsed.data }] : [];
  });
}

/**
 * Creates a tool, or replaces one's definition.
 *
 * `secret` is `"keep"` to leave a stored secret as it is, which is what an edit that does
 * not retype the secret means; null removes it.
 */
export async function saveHttpTool(params: {
  readonly workspaceId: string;
  /** Absent to create. */
  readonly id?: string;
  readonly input: HttpToolInput;
  readonly secret: ToolSecret | null | "keep";
}): Promise<Result<{ readonly id: string }>> {
  const db = getDb();
  const now = new Date();
  const id = params.id ?? randomUUID();

  const existing =
    params.id === undefined
      ? undefined
      : (
          await db
            .select({ createdAt: schema.tool.createdAt })
            .from(schema.tool)
            .where(and(eq(schema.tool.workspaceId, params.workspaceId), eq(schema.tool.id, id)))
            .limit(1)
        )[0];
  if (params.id !== undefined && existing === undefined) {
    return err(appError("not_found", "That tool is not in this workspace.", { retryable: false }));
  }

  const definition = httpToolSchema.safeParse({
    ...params.input,
    id,
    workspaceId: params.workspaceId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
  if (!definition.success) {
    return err(
      appError("invalid_input", "The tool's settings are not valid.", {
        retryable: false,
        cause: definition.error,
      }),
    );
  }

  const secret = params.secret === "keep" ? null : secretColumns(params.secret);
  if (secret !== null && !secret.ok) return secret;

  const base = {
    name: definition.data.name,
    description: definition.data.description,
    kind: "http",
    definition: definition.data,
  };
  // A kept secret leaves its columns out of the update entirely.
  const columns = secret === null ? base : { ...base, ...secret.value };

  try {
    if (existing === undefined) {
      await db.insert(schema.tool).values({
        id,
        workspaceId: params.workspaceId,
        ...NO_SECRET,
        ...columns,
      });
    } else {
      await db
        .update(schema.tool)
        .set(columns)
        .where(and(eq(schema.tool.workspaceId, params.workspaceId), eq(schema.tool.id, id)));
    }
  } catch (cause) {
    if (isUniqueViolation(cause, "tool_workspace_name_key")) {
      return err(nameTaken(definition.data.name));
    }
    throw new Error("Failed to save a tool", { cause });
  }
  return ok({ id });
}

/** Deletes a tool and its secret. Returns whether a row matched. */
export async function deleteTool(params: {
  readonly workspaceId: string;
  readonly id: string;
}): Promise<boolean> {
  const deleted = await getDb()
    .delete(schema.tool)
    .where(and(eq(schema.tool.workspaceId, params.workspaceId), eq(schema.tool.id, params.id)))
    .returning({ id: schema.tool.id });
  return deleted.length > 0;
}

/**
 * The decrypted secret header of each named tool that has one, keyed by tool id, for a
 * call or a test to add to the request. A secret that no longer decrypts is left out, so
 * the request goes without it and the tool's own error says why.
 */
export async function getToolSecretHeaders(params: {
  readonly workspaceId: string;
  readonly ids: readonly string[];
}): Promise<ReadonlyMap<string, Readonly<Record<string, string>>>> {
  if (params.ids.length === 0) return new Map();
  const rows = await getDb()
    .select({
      id: schema.tool.id,
      secretHeaderName: schema.tool.secretHeaderName,
      secretCiphertext: schema.tool.secretCiphertext,
      secretIv: schema.tool.secretIv,
      secretAuthTag: schema.tool.secretAuthTag,
      secretWrappedDataKey: schema.tool.secretWrappedDataKey,
      secretKeyVersion: schema.tool.secretKeyVersion,
    })
    .from(schema.tool)
    .where(
      and(
        eq(schema.tool.workspaceId, params.workspaceId),
        inArray(schema.tool.id, [...params.ids]),
      ),
    );

  const headers = new Map<string, Readonly<Record<string, string>>>();
  for (const row of rows) {
    if (
      row.secretHeaderName === null ||
      row.secretCiphertext === null ||
      row.secretIv === null ||
      row.secretAuthTag === null ||
      row.secretWrappedDataKey === null ||
      row.secretKeyVersion === null
    ) {
      continue;
    }
    const decrypted = decryptCredential({
      ciphertext: row.secretCiphertext,
      iv: row.secretIv,
      authTag: row.secretAuthTag,
      wrappedDataKey: row.secretWrappedDataKey,
      keyVersion: row.secretKeyVersion,
    });
    const value = decrypted.ok ? decrypted.value["value"] : undefined;
    if (value !== undefined) headers.set(row.id, { [row.secretHeaderName]: value });
  }
  return headers;
}
