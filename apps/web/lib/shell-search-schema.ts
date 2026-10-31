import { z } from "zod";

/**
 * The shapes the header's two endpoints answer with, shared by the routes that
 * produce them and the client components that read them.
 *
 * Its own file, and free of any database import, because the readers are client
 * components: importing `shell-search.ts` from one would pull the Drizzle schema
 * and the `pg` driver into the browser bundle. The client parses the response with
 * these rather than trusting it, since it crosses a network boundary.
 */

export const searchResultsSchema = z.object({
  agents: z.array(
    z.object({ id: z.string(), name: z.string(), description: z.string().nullable() }),
  ),
  calls: z.array(
    z.object({
      id: z.string(),
      agentName: z.string(),
      fromNumber: z.string().nullable(),
      toNumber: z.string().nullable(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
  numbers: z.array(z.object({ id: z.string(), e164: z.string(), label: z.string().nullable() })),
  campaigns: z.array(z.object({ id: z.string(), name: z.string(), status: z.string() })),
});

export type SearchResults = z.infer<typeof searchResultsSchema>;

export const recordLabelSchema = z.object({ label: z.string() });

/** How many calls are connected right now, for the count beside Calls in the nav. */
export const liveCallsSchema = z.object({ count: z.number().int().nonnegative() });
