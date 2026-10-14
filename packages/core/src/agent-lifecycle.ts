/**
 * Whether an agent can take a call, judged from its row alone.
 *
 * The one answer the dashboard and the voice engine share. Archived is checked before
 * draft because archiving clears `currentVersion`, and an archived agent reported as
 * "never saved" would send the user to a builder that no longer exists.
 *
 * Callability is the floor. `agentBlockers` in the web app builds on it with the
 * checks a working call also needs (a voice, a prompt, connected providers).
 */
export type AgentLifecycleState = {
  readonly archivedAt: Date | null;
  readonly currentVersion: number | null;
};

export type AgentCallability =
  | { readonly status: "callable"; readonly version: number }
  | { readonly status: "missing" }
  | { readonly status: "archived" }
  | { readonly status: "draft" };

export function agentCallability(agent: AgentLifecycleState | undefined): AgentCallability {
  if (agent === undefined) return { status: "missing" };
  if (agent.archivedAt !== null) return { status: "archived" };
  if (agent.currentVersion === null) return { status: "draft" };
  return { status: "callable", version: agent.currentVersion };
}

/**
 * Whether a number may be pointed at this agent: it exists and is not archived.
 *
 * A draft may be bound, so a number can be set up before the agent's first save.
 */
export function isBindableAgent(
  agent: Pick<AgentLifecycleState, "archivedAt"> | undefined,
): boolean {
  return agent !== undefined && agent.archivedAt === null;
}
