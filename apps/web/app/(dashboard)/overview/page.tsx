import type { Metadata } from "next";
import Link from "next/link";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { ButtonLink, Icon, PageBody, PageHeader } from "@voxai/ui";
import { AttentionPanel } from "../../../components/AttentionPanel";
import { AutoRefresh } from "../../../components/AutoRefresh";
import { LiveCallsPanel } from "../../../components/LiveCallsPanel";
import { OverviewStats } from "../../../components/OverviewStats";
import { SetupChecklist } from "../../../components/SetupChecklist";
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
 * is something happening on the phones right now, and did anything break. So live
 * calls come first and full width, the 24-hour figures second, and what needs fixing
 * third, each item ending in a link to where the fix is made.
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

export default async function OverviewPage() {
  const { workspace } = await requireWorkspace("/overview");

  // One clock for the whole page, so the live timers and the 24-hour window are
  // measured from the same instant.
  const now = new Date();

  const [live, stats, attention, setup] = await Promise.all([
    getLiveCalls(workspace.id, now),
    getCallStats(workspace.id, now),
    getAttentionItems(workspace.id, now),
    getSetupSteps(workspace.id),
  ]);

  return (
    <PageBody>
      <AutoRefresh />
      <PageHeader
        title="Overview"
        description={`What is happening across ${workspace.name} right now.`}
        actions={
          <ButtonLink
            as={Link}
            href="/agents"
            variant="secondary"
            startIcon={<Icon icon={PlusSignIcon} />}
          >
            New agent
          </ButtonLink>
        }
      />

      {isSetupComplete(setup) ? null : <SetupChecklist steps={setup} />}

      <LiveCallsPanel live={live} asOf={now.toISOString()} />

      <OverviewStats stats={stats} />

      <AttentionPanel items={attention} />
    </PageBody>
  );
}
