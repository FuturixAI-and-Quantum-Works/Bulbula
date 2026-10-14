/**
 * Whether a campaign can place calls with an agent, judged from the agent row.
 *
 * Archived is checked before draft on purpose: archiving clears `currentVersion`, so an
 * archived agent would otherwise be reported as "never saved", which sends the user to
 * a builder that 404s. Plan 010 replaces this with the shared callability predicate in
 * `@voxai/core`; until then campaign start and campaign create both use this one.
 */
export type CampaignAgentRefusal = "missing" | "archived" | "draft";

export type CampaignAgentRow = {
  readonly currentVersion: number | null;
  readonly archivedAt: Date | null;
};

export function campaignAgentRefusal(
  agent: CampaignAgentRow | undefined,
): CampaignAgentRefusal | null {
  if (agent === undefined) return "missing";
  if (agent.archivedAt !== null) return "archived";
  if (agent.currentVersion === null) return "draft";
  return null;
}
