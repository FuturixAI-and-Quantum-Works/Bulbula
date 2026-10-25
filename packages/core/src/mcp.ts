import { z } from "zod";
import { jsonSchemaObjectSchema } from "./tool";

/**
 * MCP servers a workspace connects, whose tools its agents may call mid-call.
 *
 * A server is reached over MCP's Streamable HTTP transport at a URL the workspace gives,
 * with an optional secret sent as a header. Its tool list is fetched when the server is
 * added or refreshed and stored as a snapshot, so a call offers the model those tools
 * without asking the server first: listing them at call time would add a round trip to
 * the start of every call, which the caller hears as a pause before the greeting.
 */

/**
 * One tool as an MCP server describes it.
 *
 * `name` is the server's own name for it, which may contain characters a model's
 * function calling rejects; the engine derives a safe name per call and maps back.
 */
export const mcpToolSchema = z.object({
  name: z.string().min(1).max(128),
  description: z.string().max(4000).default(""),
  inputSchema: jsonSchemaObjectSchema.default({ type: "object", properties: {} }),
});

export type McpTool = z.infer<typeof mcpToolSchema>;

/** The stored tool list, as the snapshot column holds it. */
export const mcpToolListSchema = z.array(mcpToolSchema).max(100);

/**
 * A server's address.
 *
 * HTTPS only, except for localhost, which a self-hoster may run a server on beside the
 * engine. A plain-HTTP server elsewhere would send the auth header in the clear.
 */
export const mcpServerUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => URL.canParse(value), "Enter the server's full URL, starting with https://.")
  .refine((value) => {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  }, "Use an https:// address. Plain http:// is only accepted for localhost.");

/** The header a server's secret is sent in, and the secret itself, as a form gives them. */
export const mcpServerAuthSchema = z.object({
  /** `Authorization` for a bearer token, or a server's own header such as `X-API-Key`. */
  headerName: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9-]+$/, "Letters, digits and dashes only."),
  /** Sent as given, so a bearer token is entered as `Bearer …`. */
  value: z.string().min(1).max(4000),
});

export type McpServerAuth = z.infer<typeof mcpServerAuthSchema>;
