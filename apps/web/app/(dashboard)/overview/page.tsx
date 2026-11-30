import type { Metadata } from "next";
import Link from "next/link";
import { Mic01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { listCredentials } from "@voxai/db";
import { ButtonLink, Icon, PageBody, PageHeader, Row, Status, Text, TextLink } from "@voxai/ui";
import { AttentionPanel } from "../../../components/AttentionPanel";
import { AutoRefresh } from "../../../components/AutoRefresh";
import { LiveCallsPanel } from "../../../components/LiveCallsPanel";
import { OverviewAgents } from "../../../components/OverviewAgents";
import { OverviewFirstRun } from "../../../components/OverviewFirstRun";
import { OverviewShortcuts } from "../../../components/OverviewShortcuts";
import { OverviewStats } from "../../../components/OverviewStats";
import { RecentCalls } from "../../../components/RecentCalls";
import { SetupChecklist } from "../../../components/SetupChecklist";
import { toAgentListItem, type AgentListItem } from "../../../lib/agent-list";
import { listAgents } from "../../../lib/agent-queries";
import { formatDateTimeParts } from "../../../lib/format";
import { isSetupComplete } from "../../../lib/overview-metrics";
import {
  getAttentionItems,
  getCallStats,
  getLiveCalls,
  getRecentCalls,
  getSetupSteps,
} from "../../../lib/queries/overview";
import { requireWorkspace } from "../../../lib/session";

export const metadata: Metadata = { title: "Home" };

/**
 * The dashboard's home.
 *
 * Someone who opens this every morning wants two answers before they read anything:
 * is something happening on the phones right now, and did anything break. The greeting
 * answers both in one sentence; then live calls while there are any (an empty panel
 * repeated what the greeting had just said), the 24-hour figures, the newest calls
 * beside the agents that took them, and what needs fixing, each item ending in a link to
 * where the fix is made. A row of starting points closes the page.
 *
 * A workspace with no agent and no call sees the first-run hero and the setup path in
 * place of all that: a page of empty figures would say "broken" where it should say
 * "not started". A workspace part-way through setup keeps the full page with the path as
 * one line on top, and the path disappears once every step is real. Nothing here is a placeholder: a
 * figure with no data behind it says so, because a fake "142 calls today" cannot be told
 * from a real one at a glance and someone will screenshot it.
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

/**
 * One line on the state of things: live calls first, then what needs fixing. The live
 * part carries the teal dot, and the attention part is a link down to the list.
 */
function Headline({ liveCount, attentionCount }: { liveCount: number; attentionCount: number }) {
  const liveText =
    liveCount === 0
      ? "No calls in progress."
      : liveCount === 1
        ? "An agent is on a call right now."
        : `${liveCount} calls are in progress right now.`;
  const attentionText =
    attentionCount === 1
      ? "One thing needs your attention."
      : `${attentionCount} things need your attention.`;

  return (
    <Row as="span" gap="md" align="center">
      {liveCount > 0 ? (
        <Status tone="live">{liveText}</Status>
      ) : attentionCount === 0 ? (
        <Text as="span" size="sm" tone="muted">
          Everything is running. {liveText}
        </Text>
      ) : (
        <Text as="span" size="sm" tone="muted">
          {liveText}
        </Text>
      )}
      {attentionCount === 0 ? null : (
        <TextLink as={Link} href="#overview-attention" tone="accent" variant="inline">
          {attentionText}
        </TextLink>
      )}
    </Row>
  );
}

/** The agent a "Test call" opens: a working one if there is one, else the busiest. */
function agentToTest(agents: readonly AgentListItem[]): AgentListItem | undefined {
  return agents.find((agent) => agent.status === "live") ?? agents[0];
}

export default async function OverviewPage() {
  const { workspace, user } = await requireWorkspace("/overview");

  // One clock for the whole page, so the live timers and the 24-hour window are
  // measured from the same instant.
  const now = new Date();

  const [live, stats, attention, setup, agents, credentials, recent] = await Promise.all([
    getLiveCalls(workspace.id, now),
    getCallStats(workspace.id, now),
    getAttentionItems(workspace.id, now),
    getSetupSteps(workspace.id),
    listAgents(workspace.id, { timeZone: workspace.timezone, now }),
    listCredentials({ workspaceId: workspace.id }),
    getRecentCalls(workspace.id, now),
  ]);
  const firstName = user.name.trim().split(/\s+/)[0] ?? "";
  const agentItems = agents
    .map((agent) => toAgentListItem(agent, credentials))
    .toSorted((left, right) => right.callsLast7Days - left.callsLast7Days);
  const { date, time } = formatDateTimeParts(now, workspace.timezone);
  const hasCalledBefore = setup.some((step) => step.id === "test-call" && step.isDone);

  if (agentItems.length === 0 && !hasCalledBefore) {
    return (
      <PageBody>
        <AutoRefresh />
        <OverviewFirstRun
          where={`${workspace.name} · ${date}, ${time}`}
          isClear={attention.length === 0}
        />
        <SetupChecklist steps={setup} />
        {attention.length === 0 ? null : <AttentionPanel items={attention} />}
      </PageBody>
    );
  }

  const testAgent = agentToTest(agentItems);

  return (
    <PageBody>
      <AutoRefresh />
      <PageHeader
        eyebrow={`${workspace.name} · ${date}, ${time}`}
        title={
          firstName === ""
            ? greeting(now, workspace.timezone)
            : `${greeting(now, workspace.timezone)}, ${firstName}`
        }
        description={<Headline liveCount={live.total} attentionCount={attention.length} />}
        actions={
          <>
            {testAgent === undefined ? null : (
              <ButtonLink
                as={Link}
                href={`/agents/${testAgent.id}`}
                variant="voice"
                startIcon={<Icon icon={Mic01Icon} />}
              >
                Test call
              </ButtonLink>
            )}
            <ButtonLink
              as={Link}
              href="/agents/new"
              variant="primary"
              startIcon={<Icon icon={PlusSignIcon} />}
            >
              New agent
            </ButtonLink>
          </>
        }
      />

      {isSetupComplete(setup) ? null : <SetupChecklist steps={setup} isCompact />}

      {/* Only while a call is live. Otherwise the headline already says none is. */}
      {live.total === 0 ? null : (
        <LiveCallsPanel live={live} asOf={now.toISOString()} timeZone={workspace.timezone} />
      )}

      <OverviewStats stats={stats} />

      <Row
        gap="xl"
        align="start"
        className={
          agentItems.length === 0
            ? "grid grid-cols-1"
            : "grid grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]"
        }
      >
        <RecentCalls calls={recent} timeZone={workspace.timezone} />
        <OverviewAgents agents={agentItems} />
      </Row>

      <AttentionPanel items={attention} />

      <OverviewShortcuts />
    </PageBody>
  );
}
