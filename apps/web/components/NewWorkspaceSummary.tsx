import {
  CheckmarkCircle02Icon,
  Call02Icon,
  MinusSignIcon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { Avatar, Card, Divider, Row, Stack, SummaryList, Text, type SummaryListItem } from "@voxai/ui";

/**
 * What the workspace being created will start with, updated as the form changes: its
 * name and zone, which of the current workspace's setup comes across, and what does not.
 *
 * Beside the form rather than under it so the effect of a checkbox is visible while the
 * hand is still on it. It describes the copy the action will make from the same inputs
 * the form sends, so a line here and a row in the new workspace cannot disagree.
 */

export type NewWorkspaceSummaryProps = {
  name: string;
  timezone: string;
  currentWorkspaceName: string;
  /** Whether the user may copy at all. A member's new workspace starts empty. */
  canCopy: boolean;
  connections: number;
  agents: { available: number; copied: boolean };
  knowledgeBases: { available: number; copied: boolean };
};

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** One line for something that may be brought over: copied, left behind, or not there to copy. */
function copyLine(
  available: number,
  noun: string,
  isCopied: boolean,
): SummaryListItem {
  if (available === 0) {
    return { icon: MinusSignIcon, tone: "quiet", label: `No ${noun}s to bring over` };
  }
  return isCopied
    ? { icon: CheckmarkCircle02Icon, tone: "done", label: `${plural(available, noun)}, copied` }
    : { icon: MinusSignIcon, tone: "quiet", label: `${plural(available, noun)}, left behind` };
}

export function NewWorkspaceSummary({
  name,
  timezone,
  currentWorkspaceName,
  canCopy,
  connections,
  agents,
  knowledgeBases,
}: NewWorkspaceSummaryProps) {
  const trimmed = name.trim();
  const shown = trimmed === "" ? "Your new workspace" : trimmed;

  const items: SummaryListItem[] = [
    copyLine(connections, "provider connection", canCopy),
    copyLine(agents.available, "agent", canCopy && agents.copied),
    copyLine(knowledgeBases.available, "knowledge base", canCopy && knowledgeBases.copied),
    { icon: UserGroupIcon, tone: "quiet", label: "You as the only member" },
    { icon: Call02Icon, tone: "quiet", label: "No phone numbers, calls or campaigns" },
  ];

  return (
    <Card as="aside" aria-label="What the new workspace starts with" className="grow basis-80">
      <Stack gap="lg">
        <Text size="xs" eyebrow tone="subtle">
          The new workspace starts with
        </Text>

        <Row gap="md" wrap={false}>
          {/* An empty name draws "?", so the tile does not claim a letter nobody typed. */}
          <Avatar subject="workspace" size="lg" name={trimmed} decorative />
          <Stack gap="none" className="min-w-0">
            <Text weight="medium" tone={trimmed === "" ? "subtle" : "default"}>
              {shown}
            </Text>
            <Text mono size="xs" tone="subtle">
              {timezone}
            </Text>
          </Stack>
        </Row>

        <SummaryList items={items} label="What the new workspace starts with" />

        <Divider subtle />
        <Text size="xs" tone="subtle">
          {canCopy
            ? `Only an owner or admin of ${currentWorkspaceName} can bring its connections, agents and knowledge bases over. Anyone else gets an empty workspace.`
            : `You are not an owner or admin of ${currentWorkspaceName}, so nothing comes over and the new workspace starts empty.`}
        </Text>
      </Stack>
    </Card>
  );
}
