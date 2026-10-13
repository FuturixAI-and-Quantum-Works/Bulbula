"use client";

import { useState, useTransition } from "react";
import { PauseIcon, PlayIcon, StopIcon } from "@hugeicons/core-free-icons";
import { Button, Dialog, Icon, Row, Text, toast } from "@voxai/ui";
import type { CampaignStatus } from "@voxai/core";
import { setCampaignStatus } from "../app/(dashboard)/campaigns/actions";
import { allowedCampaignTransitions } from "../lib/campaign-status";

/**
 * Start, pause, and stop for one campaign.
 *
 * ## Why the buttons are derived from a table
 *
 * Which controls appear comes from `allowedCampaignTransitions`, the same table the
 * server action checks. A UI that offers "Resume" on a completed campaign and a
 * server action that refuses it reads as a broken button, and keeping both sides
 * honest means neither hand-writes the conditions.
 *
 * ## Why stopping asks and pausing does not
 *
 * Pausing is reversible: progress is kept and the campaign resumes where it left off,
 * so a confirmation would be friction for nothing. Stopping is not — the remaining
 * contacts are marked skipped and will never be called — so it goes through a dialog
 * that says how many people that is. `AGENTS.md` reserves confirmation for the
 * actions that deserve it, and spending it on the reversible one is how users learn
 * to click through dialogs without reading.
 */

export type CampaignStatusControlsProps = {
  campaignId: string;
  status: CampaignStatus;
  /**
   * How many contacts have not been dialled yet, for the stop confirmation. The
   * number is the whole point of the dialog: "stop this campaign" is abstract,
   * "1,204 people will not be called" is a decision.
   */
  remainingContacts: number;
  /** False for a member, who may watch a campaign but not spend the balance. */
  canAdminister: boolean;
};

export function CampaignStatusControls({
  campaignId,
  status,
  remainingContacts,
  canAdminister,
}: CampaignStatusControlsProps) {
  const [isPending, startTransition] = useTransition();
  const [isConfirmingStop, setIsConfirmingStop] = useState(false);

  const allowed: readonly CampaignStatus[] = allowedCampaignTransitions[status];

  function move(next: CampaignStatus, successMessage: string): void {
    startTransition(async () => {
      const result = await setCampaignStatus(campaignId, next);
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      toast.success(successMessage);
      setIsConfirmingStop(false);
    });
  }

  // A member sees the state but no controls. Rendering disabled buttons instead would
  // suggest the action is temporarily unavailable rather than not theirs.
  if (!canAdminister) return null;

  // Nothing to offer on a finished campaign. An empty row rather than a disabled
  // cluster, for the same reason.
  if (allowed.length === 0) return null;

  return (
    <Row gap="sm" align="center">
      {allowed.includes("running") ? (
        <Button
          variant="primary"
          size="sm"
          loading={isPending}
          startIcon={<Icon icon={PlayIcon} />}
          onClick={() =>
            move(
              "running",
              // The two starts are different events and the confirmation says which.
              status === "paused" ? "Campaign resumed." : "Campaign started.",
            )
          }
        >
          {status === "paused" ? "Resume" : "Start"}
        </Button>
      ) : null}

      {allowed.includes("paused") ? (
        <Button
          variant="secondary"
          size="sm"
          loading={isPending}
          startIcon={<Icon icon={PauseIcon} />}
          onClick={() => move("paused", "Campaign paused. Calls in flight will finish.")}
        >
          Pause
        </Button>
      ) : null}

      {allowed.includes("aborted") ? (
        <Button
          variant="secondary"
          size="sm"
          startIcon={<Icon icon={StopIcon} />}
          onClick={() => setIsConfirmingStop(true)}
        >
          Stop
        </Button>
      ) : null}

      <Dialog
        open={isConfirmingStop}
        onOpenChange={setIsConfirmingStop}
        title="Stop this campaign for good?"
        // Says what is lost, in people rather than in rows.
        description={
          remainingContacts === 0
            ? "No contacts are left to dial, so nothing more would have been called anyway."
            : `${remainingContacts.toLocaleString("en-US")} ${remainingContacts === 1 ? "contact has" : "contacts have"} not been dialled. Stopping marks them skipped, and they will not be called.`
        }
        // An accidental click outside must not dismiss a destructive confirmation
        // half-read.
        dismissible={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsConfirmingStop(false)}>
              Keep it running
            </Button>
            <Button
              variant="danger"
              loading={isPending}
              onClick={() => move("aborted", "Campaign stopped.")}
            >
              Stop the campaign
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          Calls already in flight will finish and their results will be recorded. Pause instead if
          you might want to continue later — a paused campaign keeps its place.
        </Text>
      </Dialog>
    </Row>
  );
}
