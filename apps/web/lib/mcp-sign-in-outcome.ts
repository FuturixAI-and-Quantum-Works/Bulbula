import { z } from "zod";

/**
 * How an MCP sign-in ended, carried from the callback route to the Tools page in a
 * cookie that lives for a minute.
 *
 * Parsed on the way back in, because a cookie is input like any other.
 */

export const MCP_SIGN_IN_COOKIE = "voxai_mcp_sign_in";

/**
 * Where that cookie is sent. The callback sets it with this path and the Tools page clears
 * it with this path, and a delete only finds a cookie whose path matches.
 */
export const MCP_SIGN_IN_PATH = "/tools";

/**
 * What to tell someone who has just connected an app: what it offers, when that is known,
 * and where to go next. Shared by the Tools page and the Add tool page.
 */
export function appConnectedNote(toolCount: number | null): string {
  const next = "Turn it on for an agent under Tools and apps.";
  if (toolCount === null) return next;
  return `${toolCount === 1 ? "It offers 1 tool." : `It offers ${toolCount} tools.`} ${next}`;
}

/**
 * Set when a sign-in was opened in a pop-up from an agent page, so the callback sends
 * the pop-up to a page that reports back to its opener and closes, instead of to the
 * Tools page inside the pop-up.
 */
export const MCP_POPUP_COOKIE = "voxai_mcp_popup";

/** The message the pop-up posts to the page that opened it. */
export const APP_CONNECTED_MESSAGE = "voxai-app-connected";

export const appConnectedMessageSchema = z.object({
  type: z.literal(APP_CONNECTED_MESSAGE),
  ok: z.boolean(),
  name: z.string().max(100).nullable(),
});

export type AppConnectedMessage = z.infer<typeof appConnectedMessageSchema>;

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
