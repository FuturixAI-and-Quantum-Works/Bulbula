import { z } from "zod";

/**
 * How an MCP sign-in ended, carried from the callback route to the Tools page in a
 * cookie that lives for a minute.
 *
 * Parsed on the way back in, because a cookie is input like any other.
 */

export const MCP_SIGN_IN_COOKIE = "voxai_mcp_sign_in";

const outcomeSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    name: z.string().max(100),
    toolCount: z.number().int().min(0),
  }),
  z.object({ ok: z.literal(false), message: z.string().max(600) }),
]);

export type McpSignInOutcome = z.infer<typeof outcomeSchema>;

export function serializeMcpSignInOutcome(outcome: McpSignInOutcome): string {
  return JSON.stringify(outcome);
}

/** The outcome in a cookie's value, or null when there is none or it does not parse. */
export function parseMcpSignInOutcome(value: string | undefined): McpSignInOutcome | null {
  if (value === undefined) return null;
  try {
    const parsed = outcomeSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
