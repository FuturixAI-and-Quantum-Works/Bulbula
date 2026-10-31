import {
  Alert02Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
} from "@hugeicons/core-free-icons";
import { Badge, Icon, LiveDot, type IconSvgElement } from "@voxai/ui";
import type { ContactStatus } from "@voxai/core";
import { contactStatusPresentation } from "../lib/campaign-status";

/**
 * One contact's state in a campaign, as a badge.
 *
 * Same construction as `CampaignStatusBadge`: a glyph that differs by shape, then the
 * word, with the pulsing dot reserved for a contact who is on the phone right now.
 */

const glyph = {
  pending: Clock01Icon,
  // `dialing` shows the live dot instead; the entry keeps the table total.
  dialing: Clock01Icon,
  done: CheckmarkCircle02Icon,
  failed: CancelCircleIcon,
  skipped: Alert02Icon,
} satisfies Record<ContactStatus, IconSvgElement>;

export function ContactStatusBadge({ status }: { status: ContactStatus }) {
  const presentation = contactStatusPresentation[status];

  return (
    <Badge
      tone={presentation.tone}
      startIcon={status === "dialing" ? <LiveDot /> : <Icon icon={glyph[status]} />}
    >
      {presentation.label}
    </Badge>
  );
}
