"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Delete02Icon,
  MoreVerticalIcon,
  PauseIcon,
  PlayIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import {
  Button,
  Dialog,
  HelpText,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Row,
  Text,
  toast,
} from "@voxai/ui";
import type { CampaignStatus } from "@voxai/core";
import { deleteCampaign, setCampaignStatus } from "../app/(dashboard)/campaigns/actions";
import { allowedCampaignTransitions, canDeleteCampaign } from "../lib/campaign-status";

/**
 * Start, pause, resume, stop and delete for one campaign.
 *
 * ## Why the buttons are derived from a table
 *
 * Which controls appear comes from `allowedCampaignTransitions`, the same table the
 * server action checks. A UI that offers "Resume" on a completed campaign and a
 * server action that refuses it reads as a broken button, and keeping both sides
 * honest means neither hand-writes the conditions.
 *
 * ## Two tiers, kept apart
 *
 * Start, Pause and Resume sit on the surface: they are reversible and they are the
 * everyday verbs. Start asks first, because the first calls it places are real, and "Start
 * now" on a scheduled row overrides the time someone chose; Resume and Pause do not. Stop
 * and Delete are irreversible, so they live in the overflow menu
 * behind a danger-coloured row and a confirmation that says what cannot be undone. A
 * Stop button one pixel from Pause is the layout that gets a campaign stopped by a
 * mis-click, and a confirmation worded the same for both teaches users to click
 * through without reading.
 */

export type CampaignStatusControlsProps = {
  campaignId: string;
  campaignName: string;
  status: CampaignStatus;
  /**
   * How many contacts have not been dialled yet, for the stop confirmation. The
   * number is the whole point of the dialog: "stop this campaign" is abstract,
   * "1,204 people will not be called" is a decision.
   */
  remainingContacts: number;
  /** How many contacts the campaign holds, for the delete confirmation. */
  totalContacts: number;
  /** False for a member, who may watch a campaign but not dial its contacts. */
  canAdminister: boolean;
  /**
   * Where the controls sit. In a list row the start button is quiet, so a page of
   * campaigns does not show a column of loud buttons; in a page header it is the main
   * action.
   */
  placement: "row" | "header";
};

function people(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "contact" : "contacts"}`;
}

export function CampaignStatusControls({
  campaignId,
  campaignName,
  status,
  remainingContacts,
  totalContacts,
  canAdminister,
  placement,
}: CampaignStatusControlsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<"start" | "stop" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allowed: readonly CampaignStatus[] = allowedCampaignTransitions[status];
  const mayStop = allowed.includes("aborted");
  const mayDelete = canDeleteCampaign(status);

  function move(next: CampaignStatus, successMessage: string): void {
    setError(null);
    startTransition(async () => {
      const result = await setCampaignStatus(campaignId, next);
      if (result.status === "error") {
        // In the dialog when one is open, since a toast would sit behind it.
        if (confirming === null) toast.error(result.message);
        else setError(result.message);
        return;
      }
      toast.success(successMessage);
      setConfirming(null);
    });
  }

  function remove(): void {
    setError(null);
    startTransition(async () => {
      const result = await deleteCampaign(campaignId);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      toast.success(`Deleted ${campaignName}`);
      setConfirming(null);
      // Off the page that no longer exists; on the list, refresh drops the row.
      if (placement === "header") router.push("/campaigns");
      else router.refresh();
    });
  }

  function close(open: boolean): void {
    if (open) return;
    setConfirming(null);
    setError(null);
  }

  // A member sees the state but no controls. Rendering disabled buttons instead would
  // suggest the action is temporarily unavailable rather than not theirs.
  if (!canAdminister) return null;

  if (allowed.length === 0 && !mayDelete) return null;

  const surface = placement === "header" ? "primary" : "secondary";

  return (
    <Row gap="sm" align="center" wrap={false}>
      {allowed.includes("running") ? (
        <Button
          variant={surface}
          size="sm"
          loading={isPending && confirming === null}
          startIcon={<Icon icon={PlayIcon} />}
          onClick={() =>
            // Resuming carries on a campaign someone already approved. Starting one places
            // the first real calls, so it asks first.
            status === "paused" ? move("running", "Campaign resumed.") : setConfirming("start")
          }
        >
          {status === "paused" ? "Resume" : status === "scheduled" ? "Start now" : "Start"}
        </Button>
      ) : null}

      {allowed.includes("paused") ? (
        <Button
          variant="secondary"
          size="sm"
          loading={isPending && confirming === null}
          startIcon={<Icon icon={PauseIcon} />}
          onClick={() => move("paused", "Campaign paused. Calls in flight will finish.")}
        >
          Pause
        </Button>
      ) : null}

      {mayStop || mayDelete ? (
        <Menu
          label={`More actions for ${campaignName}`}
          align="end"
          trigger={
            <IconButton
              label={`More actions for ${campaignName}`}
              icon={<Icon icon={MoreVerticalIcon} size="md" />}
              size="sm"
              variant="ghost"
            />
          }
        >
          {mayStop ? (
            <MenuItem
              danger
              icon={<Icon icon={StopIcon} size="sm" />}
              onSelect={() => setConfirming("stop")}
            >
              Stop for good
            </MenuItem>
          ) : null}
          {mayStop && mayDelete ? <MenuSeparator /> : null}
          {mayDelete ? (
            <MenuItem
              danger
              icon={<Icon icon={Delete02Icon} size="sm" />}
              onSelect={() => setConfirming("delete")}
            >
              Delete campaign
            </MenuItem>
          ) : null}
        </Menu>
      ) : null}

      <Dialog
        open={confirming === "start"}
        onOpenChange={close}
        title={status === "scheduled" ? `Start ${campaignName} now?` : `Start ${campaignName}?`}
        description={
          remainingContacts === 0
            ? "No contacts are left to dial."
            : `${people(remainingContacts)} will be called as soon as you confirm. These are real calls on your carrier account.`
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              Not yet
            </Button>
            <Button
              variant="primary"
              loading={isPending}
              onClick={() => move("running", "Campaign started.")}
            >
              {status === "scheduled" ? "Start now" : "Start calling"}
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          {status === "scheduled" ? "This skips its scheduled start. " : ""}
          Calls go out only inside the agent&apos;s calling window. Pause at any time; calls already
          on the line will finish.
        </Text>
        {error === null ? null : <HelpText tone="error">{error}</HelpText>}
      </Dialog>

      <Dialog
        open={confirming === "stop"}
        onOpenChange={close}
        title={`Stop ${campaignName} for good?`}
        description={
          remainingContacts === 0
            ? "No contacts are left to dial, so nothing more would have been called anyway."
            : `${people(remainingContacts)} not dialled yet will be marked skipped and never called. This cannot be undone, and a stopped campaign cannot be resumed.`
        }
        // An accidental click outside must not dismiss a destructive confirmation
        // half-read.
        dismissible={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={isPending}
              onClick={() => move("aborted", "Campaign stopped.")}
            >
              Stop for good
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          Calls already in flight will finish and their results will be recorded. To keep the option
          of calling the rest later, pause the campaign instead.
        </Text>
        {error === null ? null : <HelpText tone="error">{error}</HelpText>}
      </Dialog>

      <Dialog
        open={confirming === "delete"}
        onOpenChange={close}
        title={`Delete ${campaignName}?`}
        description={`The campaign and its list of ${people(totalContacts)} will be removed for good. This cannot be undone.`}
        dismissible={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={isPending} onClick={remove}>
              Delete campaign
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          Calls this campaign already placed stay in Calls with their transcripts and recordings.
          What goes is the contact list and each contact&apos;s attempts and state.
        </Text>
        {error === null ? null : <HelpText tone="error">{error}</HelpText>}
      </Dialog>
    </Row>
  );
}
