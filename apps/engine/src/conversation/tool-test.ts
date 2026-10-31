import { and, eq } from "drizzle-orm";
import {
  appError,
  defaultAgentConfig,
  err,
  jsonValueSchema,
  ok,
  toolSchema,
  type Result,
} from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { z } from "zod";
import { withSecretHeaders } from "../store/agent.js";
import { guardedToolFetch } from "./tool-fetch.js";
import { executeTool } from "./tools.js";

/**
 * Running one saved tool with sample arguments, for the dashboard's Test button.
 *
 * The same path a call takes: the stored definition, its secret header, the guarded fetch
 * and the same timeouts, so a tool that passes here behaves the same on a call. Only the
 * engine holds that path, which is why the dashboard asks the engine rather than calling
 * the endpoint itself.
 */

export const toolTestRequestSchema = z.object({
  // A format check: the workspace id comes from the dashboard's session, and a seeded
  // workspace's id is not an RFC version.
  workspaceId: z.guid(),
  toolId: z.string().uuid(),
  arguments: z.record(z.string(), jsonValueSchema).default({}),
});

export type ToolTestResult = {
  /** True when the tool answered without an error. */
  readonly succeeded: boolean;
  readonly durationMs: number;
  /** What the model would be told, which is what a test needs to show. */
  readonly content: string;
};

export async function testTool(params: {
  readonly request: z.infer<typeof toolTestRequestSchema>;
  readonly allowsPrivateNetworks: boolean;
}): Promise<Result<ToolTestResult>> {
  const { workspaceId, toolId } = params.request;
  const [row] = await getDb()
    .select({ definition: schema.tool.definition })
    .from(schema.tool)
    .where(and(eq(schema.tool.workspaceId, workspaceId), eq(schema.tool.id, toolId)))
    .limit(1);
  const parsed = toolSchema.safeParse(row?.definition);
  if (row === undefined || !parsed.success) {
    return err(appError("not_found", "That tool is not in this workspace.", { retryable: false }));
  }

  const [tool] = await withSecretHeaders(workspaceId, [parsed.data]);
  if (tool === undefined) {
    return err(appError("internal", "The tool could not be prepared.", { retryable: false }));
  }

  const execution = await executeTool({
    tool,
    toolArguments: params.request.arguments,
    config: defaultAgentConfig,
    variables: {},
    fetch: guardedToolFetch({ outbound: { allowsPrivateNetworks: params.allowsPrivateNetworks } }),
    signal: AbortSignal.timeout(15_000),
  });

  return ok({
    succeeded: execution.invocation.errorMessage === undefined,
    durationMs: execution.invocation.durationMs,
    content: execution.outcome.kind === "result" ? execution.outcome.content : "",
  });
}
