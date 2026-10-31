import {
  Calendar01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Edit02Icon,
  PauseIcon,
} from "@hugeicons/core-free-icons";
import { Badge, Icon, LiveDot, type IconSvgElement } from "@voxai/ui";
import type { CampaignStatus } from "@voxai/core";
import { campaignStatusPresentation } from "../lib/campaign-status";

/**
 * A campaign's state as a badge: a glyph, then the word.
 *
 * The glyph differs by shape as well as colour (a pencil, a calendar, a pause, a tick, a
 * cross), so a list of mixed states can be read in greyscale. A running campaign is the
 * exception and shows the pulsing teal dot, because it is the only state that is still
 * happening.
 */

const glyph = {
  draft: Edit02Icon,
  scheduled: Calendar01Icon,
  // `running` shows the live dot instead; the entry keeps the table total.
  running: PauseIcon,
  paused: PauseIcon,
  completed: CheckmarkCircle02Icon,
  aborted: CancelCircleIcon,
} satisfies Record<CampaignStatus, IconSvgElement>;

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const presentation = campaignStatusPresentation[status];

  return (
    <Badge
      tone={presentation.tone}
      startIcon={status === "running" ? <LiveDot /> : <Icon icon={glyph[status]} />}
    >
      {presentation.label}
    </Badge>
  );
}
