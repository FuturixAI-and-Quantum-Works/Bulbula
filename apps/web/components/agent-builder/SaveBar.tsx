"use client";

import { useState } from "react";
import { Alert01Icon, Edit02Icon } from "@hugeicons/core-free-icons";
import { ActionBar, Button, Dialog, Field, Icon, Input, Popover, Row, Text } from "@voxai/ui";

/**
 * The pending-changes bar: how many edits are unsaved, a way to drop them, and the
 * button that turns them into a version.
 *
 * Pinned to the bottom of the builder because the form is long and a save button at
 * the top scrolls out of reach exactly when someone has been editing for a while.
 * It appears only when there is something to decide, so a clean agent is not nagged.
 *
 * The change note lives here, in a popover, because it describes the save and not the
 * agent: it is the commit message for the version about to be created, so it belongs
 * beside the button that creates it rather than above the whole form.
 *
 * Discard asks first. The edits may be ten minutes of tuning, and a bar button sitting
 * next to Save is easy to mis-hit.
 */

export type SaveBarProps = {
  /** How many settings differ from the saved version. */
  changeCount: number;
  /** The agent has never been saved, so there may be no edits to count. */
  isFirstVersion: boolean;
  /** The version the save will create. */
  nextVersion: number;
  changeNote: string;
  onChangeNote: (next: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  isSaving: boolean;
  /** Why the last save was refused, shown in place of the count. */
  errorMessage: string | null;
};

export function SaveBar({
  changeCount,
  isFirstVersion,
  nextVersion,
  changeNote,
  onChangeNote,
  onSave,
  onDiscard,
  isSaving,
  errorMessage,
}: SaveBarProps) {
  const [isConfirmingDiscard, setIsConfirmingDiscard] = useState(false);

  const summary =
    changeCount === 0
      ? isFirstVersion
        ? "Not saved yet"
        : "No unsaved changes"
      : changeCount === 1
        ? "1 unsaved change"
        : `${changeCount} unsaved changes`;

  return (
    <>
      <ActionBar label="Unsaved changes">
        <Row gap="sm" align="center" className="grow min-w-0">
          {errorMessage === null ? (
            <Text as="span" size="sm" weight="medium" tone="inherit" tabular>
              {summary}
            </Text>
          ) : (
            <Row gap="xs" align="center" role="alert">
              <Icon icon={Alert01Icon} size="sm" />
              <Text as="span" size="sm" weight="medium" tone="inherit">
                {errorMessage}
              </Text>
            </Row>
          )}
        </Row>

        <Row gap="xs" align="center">
          <Popover
            label="Change note"
            side="top"
            align="end"
            trigger={
              <Button
                variant="inverseGhost"
                size="sm"
                startIcon={<Icon icon={Edit02Icon} size="sm" />}
              >
                {changeNote.trim() === "" ? "Add a note" : "Edit note"}
              </Button>
            }
          >
            <Field
              label="Change note"
              hint="What changed, for the version history. Optional."
            >
              {(control) => (
                <Input
                  {...control}
                  maxLength={200}
                  placeholder="Shortened the greeting"
                  value={changeNote}
                  onChange={(event) => onChangeNote(event.target.value)}
                />
              )}
            </Field>
          </Popover>

          <Button
            variant="inverseGhost"
            size="sm"
            disabled={isSaving}
            onClick={() => setIsConfirmingDiscard(true)}
          >
            Discard
          </Button>

          <Button variant="inverse" size="md" loading={isSaving} onClick={onSave}>
            {`Save version ${nextVersion}`}
          </Button>
        </Row>
      </ActionBar>

      <Dialog
        open={isConfirmingDiscard}
        onOpenChange={setIsConfirmingDiscard}
        title="Discard these changes?"
        description="The agent goes back to the live version. Anything you typed since is lost."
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
