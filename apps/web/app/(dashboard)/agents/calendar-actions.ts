"use server";

import { calendarProviderIdSchema } from "@voxai/core";
import { getCredential } from "@voxai/db";
import { calendarFor, type CalendarEventType } from "@voxai/providers";
import { runAction } from "../../../lib/action";

/**
 * The appointment types a connected calendar offers, for the agent builder's picker.
 *
 * On the server because it needs the workspace's calendar key, which never reaches the
 * browser. The list is read live each time, so a type added in Cal.com or Calendly shows
 * up without reconnecting.
 */

export type CalendarEventTypesResult =
  | { readonly status: "listed"; readonly eventTypes: readonly CalendarEventType[] }
  | { readonly status: "error"; readonly message: string };

export async function listCalendarEventTypes(
  providerId: string,
): Promise<CalendarEventTypesResult> {
  return runAction({ role: "member" }, async (context): Promise<CalendarEventTypesResult> => {
    const provider = calendarProviderIdSchema.safeParse(providerId);
    const adapter = provider.success ? calendarFor(provider.data) : undefined;
    if (!provider.success || adapter === undefined) {
      return { status: "error", message: "That calendar is not one Bulbula supports." };
    }
    const credentials = await getCredential({
      workspaceId: context.workspace.id,
      provider: provider.data,
    });
    if (!credentials.ok) return { status: "error", message: credentials.error.message };
    const listed = await adapter.listEventTypes({
      credentials: credentials.value,
      timeoutMs: 8_000,
      signal: undefined,
    });
    if (!listed.ok) return { status: "error", message: listed.error.message };
    return { status: "listed", eventTypes: listed.value };
  });
}
