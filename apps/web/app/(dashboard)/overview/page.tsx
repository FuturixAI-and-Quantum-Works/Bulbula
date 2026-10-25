import type { Metadata } from "next";
import Link from "next/link";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { listCredentials } from "@voxai/db";
import { ButtonLink, Icon, PageBody, PageHeader } from "@voxai/ui";
import { AttentionPanel } from "../../../components/AttentionPanel";
import { AutoRefresh } from "../../../components/AutoRefresh";
import { LiveCallsPanel } from "../../../components/LiveCallsPanel";
import { OverviewStats } from "../../../components/OverviewStats";
import { OverviewAgents } from "../../../components/OverviewAgents";
import { OverviewShortcuts } from "../../../components/OverviewShortcuts";
import { SetupChecklist } from "../../../components/SetupChecklist";
import { toAgentListItem } from "../../../lib/agent-list";
import { listAgents } from "../../../lib/agent-queries";
import { isSetupComplete } from "../../../lib/overview-metrics";
import {
  getAttentionItems,
  getCallStats,
  getLiveCalls,
  getSetupSteps,
} from "../../../lib/queries/overview";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Overview" };

/**
 * The dashboard's home.
 *
 * Someone who opens this every morning wants two answers before they read anything:
 * is something happening on the phones right now, and did anything break. The greeting
 * answers both in one sentence; then live calls, the four things people come here to
 * start, the 24-hour figures, their agents at a glance, and what needs fixing, each
 * item ending in a link to where the fix is made.
 *
 * A new workspace sees the setup checklist above all of that, and it disappears once
 * every step is real. Nothing on this page is a placeholder: a figure with no data
 * behind it says so, because a fake "142 calls today" cannot be told from a real one
 * at a glance and someone will screenshot it.
 *
 * Dynamic on every request, and `AutoRefresh` re-runs it every few seconds so the live
 * panel and the clocks in it stay true without a websocket.
 */
export const dynamic = "force-dynamic";

/** "Good morning" and so on, in the workspace's own time zone rather than the server's. */
function greeting(now: Date, timeZone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone }).format(now),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** One sentence on the state of things: live calls first, then what needs fixing. */
function headline(liveCount: number, attentionCount: number): string {
  if (liveCount > 0) {
    return liveCount === 1
      ? "An agent is on a call right now."
      : `${liveCount} calls are in progress right now.`;
  }
  if (attentionCount > 0) {
    return attentionCount === 1
      ? "One thing needs your attention."
      : `${attentionCount} things need your attention.`;
  }
  return "Everything is running. No calls in progress.";
}

export default async function OverviewPage() {
  const { workspace, user } = await requireWorkspace("/overview");

  // One clock for the whole page, so the live timers and the 24-hour window are
  // measured from the same instant.
  const now = new Date();

  const [live, stats, attention, setup, agents, credentials] = await Promise.all([
    getLiveCalls(workspace.id, now),
    getCallStats(workspace.id, now),
    getAttentionItems(workspace.id, now),
    getSetupSteps(workspace.id),
    listAgents(workspace.id, { timeZone: workspace.timezone, now }),
    listCredentials({ workspaceId: workspace.id }),
  ]);
  const firstName = user.name.trim().split(/\s+/)[0] ?? "";

  return (
    <PageBody>
      <AutoRefresh />
      <PageHeader
        eyebrow={workspace.name}
        title={
          firstName === ""
            ? greeting(now, workspace.timezone)
            : `${greeting(now, workspace.timezone)}, ${firstName}`
        }
        description={headline(live.calls.length, attention.length)}
        actions={
          <ButtonLink
            as={Link}
            href="/agents/new"
            variant="primary"
            startIcon={<Icon icon={PlusSignIcon} />}
          >
            New agent
          </ButtonLink>
        }
      />

      {isSetupComplete(setup) ? null : <SetupChecklist steps={setup} />}

      <LiveCallsPanel live={live} asOf={now.toISOString()} />

      <OverviewShortcuts />

      <OverviewStats stats={stats} />

      <OverviewAgents agents={agents.map((agent) => toAgentListItem(agent, credentials))} />

      <AttentionPanel items={attention} />
    </PageBody>
  );
}
