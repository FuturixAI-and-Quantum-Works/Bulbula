"use client";

import { useState } from "react";
import { Alert01Icon } from "@hugeicons/core-free-icons";
import { ActionBar, Button, Dialog, Icon, Input, Row, Stack, Text } from "@voxai/ui";

/**
 * The pending-changes bar: how many edits are unsaved and in which sections, a note for the
 * history, a way to drop the edits, and the button that saves them.
 *
 * Pinned to the bottom of the builder because the form is long and a save button at
 * the top scrolls out of reach exactly when someone has been editing for a while.
 * It appears only when there is something to decide, so a clean agent is not nagged.
 *
 * The change note is a field in the bar, not a dialog behind a button. It describes the
 * save, so it belongs beside the button that creates it, and one that is always visible
 * gets written more often than one that has to be found.
 *
 * After a refused save the bar says so, and the button offers to try again. The list of
 * what to fix is a callout at the top of the page, where the fields it names are within
 * reach; the bar only carries the verdict.
 *
 * Discard asks first. The edits may be ten minutes of tuning, and a bar button sitting
 * next to Save is easy to mis-hit.
 */

export type SaveBarProps = {
  /** How many settings differ from the saved version. */
  changeCount: number;
  /** The names of the cards those settings are in, in page order. */
  changedSections: readonly string[];
  /** The agent has never been saved, so there may be no edits to count. */
  isFirstSave: boolean;
  changeNote: string;
  onChangeNote: (next: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  isSaving: boolean;
  /** How many fields the last refused save named, which are still standing. */
  fieldsToFix: number;
  /** Why the last save was refused when no field is to blame, such as a lost connection. */
  errorMessage: string | null;
  /** Layout adjustments from the caller. */
  className?: string;
};

export function SaveBar({
  changeCount,
  changedSections,
  isFirstSave,
  changeNote,
  onChangeNote,
  onSave,
  onDiscard,
  isSaving,
  fieldsToFix,
  errorMessage,
  className,
}: SaveBarProps) {
  const [isConfirmingDiscard, setIsConfirmingDiscard] = useState(false);

  const isRefused = fieldsToFix > 0 || errorMessage !== null;

  const summary = isRefused
    ? fieldsToFix > 0
      ? `Not saved, ${fieldsToFix === 1 ? "1 field" : `${fieldsToFix} fields`} to fix`
      : "Not saved"
    : changeCount === 0
      ? isFirstSave
        ? "Not saved yet"
        : "No unsaved changes"
      : changeCount === 1
        ? "1 unsaved change"
        : `${changeCount} unsaved changes`;

  const detail =
    errorMessage !== null && fieldsToFix === 0
      ? errorMessage
      : changedSections.length === 0
        ? null
        : changedSections.join(", ");

  return (
    <>
      <ActionBar label="Unsaved changes" {...(className === undefined ? {} : { className })}>
        <Stack gap="none" className="min-w-40 grow basis-40">
          <Row gap="xs" align="center" role={isRefused ? "alert" : undefined}>
            <Icon icon={Alert01Icon} size="sm" />
            <Text as="span" size="sm" weight="semibold" tone="inherit" tabular>
              {summary}
            </Text>
          </Row>
          {detail === null ? null : (
            <Text size="xs" tone="inherit" className="opacity-75">
              {detail}
            </Text>
          )}
        </Stack>

        <Input
          tone="inverse"
          aria-label="Change note"
          maxLength={200}
          placeholder="Add a note for the history, such as Shortened the greeting"
          value={changeNote}
          onChange={(event) => onChangeNote(event.target.value)}
          wrapperClassName="grow basis-56 max-w-md"
        />

        <Row gap="xs" align="center" className="ms-auto">
          <Button
            variant="inverseGhost"
            size="md"
            disabled={isSaving || changeCount === 0}
            onClick={() => setIsConfirmingDiscard(true)}
          >
            Discard
          </Button>

          <Button variant="inverse" size="md" loading={isSaving} onClick={onSave}>
            {isRefused ? "Try saving again" : isFirstSave ? "Save agent" : "Save changes"}
          </Button>
        </Row>
      </ActionBar>

      <Dialog
        open={isConfirmingDiscard}
        onOpenChange={setIsConfirmingDiscard}
        title="Discard these changes?"
        description="The agent goes back to its saved settings. Anything you changed since is lost."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsConfirmingDiscard(false)}>
              Keep editing
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setIsConfirmingDiscard(false);
                onDiscard();
              }}
            >
              Discard changes
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          {changeCount === 1 ? "1 change" : `${changeCount} changes`} will be dropped.
        </Text>
      </Dialog>
    </>
  );
}
