import { z } from "zod";
import type { JsonValue } from "@voxai/core";

/**
 * Asking the engine to run a saved tool with sample arguments, for the Test button.
 *
 * Server-only: it sends `ENGINE_INTERNAL_TOKEN`. The engine runs the tool exactly as a
 * call would, secret header included, which is why the dashboard does not call the tool's
 * endpoint itself.
 */

const resultSchema = z.object({
  succeeded: z.boolean(),
  durationMs: z.number(),
  content: z.string(),
});

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

export type ToolTestOutcome =
  | {
      readonly status: "tested";
      readonly succeeded: boolean;
      readonly durationMs: number;
      readonly content: string;
    }
  | { readonly status: "error"; readonly message: string };

export async function runEngineToolTest(params: {
  readonly baseUrl: string;
  readonly token: string | undefined;
  readonly workspaceId: string;
  readonly toolId: string;
  readonly toolArguments: Readonly<Record<string, JsonValue>>;
}): Promise<ToolTestOutcome> {
  const headers = new Headers({ "content-type": "application/json" });
  if (params.token !== undefined) headers.set("authorization", `Bearer ${params.token}`);

  let response: Response;
  try {
    response = await fetch(new URL("/tools/test", params.baseUrl), {
      method: "POST",
      headers,
      body: JSON.stringify({
        workspaceId: params.workspaceId,
        toolId: params.toolId,
        arguments: params.toolArguments,
      }),
      // Longer than any tool's own 8 second ceiling, so the tool's timeout is what reports.
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { status: "error", message: "The voice engine could not be reached to run the test." };
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = errorSchema.safeParse(body);
    return {
      status: "error",
      message: parsed.success
        ? parsed.data.error.message
        : `The engine returned ${response.status}.`,
    };
  }
  const parsed = resultSchema.safeParse(body);
  if (!parsed.success)
    return { status: "error", message: "The engine's answer was not understood." };
  return { status: "tested", ...parsed.data };
}
