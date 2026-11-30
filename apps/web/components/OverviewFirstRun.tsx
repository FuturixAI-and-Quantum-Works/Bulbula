import { PageHeader, Text } from "@voxai/ui";

/**
 * The top of the home page for a workspace that has no agent and has never had a call.
 *
 * A heading and a sentence, and then the setup list under it is the page. This used to
 * be a full-width glowing panel with its own "Create agent" and "Connect providers"
 * buttons, which were the first two steps of the list right below it, asked twice.
 *
 * The status line says the same thing the working workspace's headline does: what is on
 * the phones and, only when nothing needs fixing, that everything is running. A workspace
 * with a failing connection and no agent yet is shown the problem below, so the line must
 * not call it all clear.
 */

export type OverviewFirstRunProps = {
  /** "Workspace name · 31 Oct, 14:05", already formatted in the workspace's zone. */
  where: string;
  /** Whether nothing is waiting in the needs-attention list. */
  isClear: boolean;
};

export function OverviewFirstRun({ where, isClear }: OverviewFirstRunProps) {
  return (
    <PageHeader
      eyebrow={where}
      title="Your first call is one test away"
      description={
        <Text as="span" size="sm" tone="muted">
          Talk to an agent from your browser, then read the transcript here when you hang up.
          {isClear ? " Nothing needs your attention." : ""}
        </Text>
      }
    />
  );
}
