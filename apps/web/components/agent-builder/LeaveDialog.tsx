"use client";

import { Alert01Icon } from "@hugeicons/core-free-icons";
import { Button, Dialog, Icon, Row, Text } from "@voxai/ui";

/**
 * "Leave without saving?", shown when a click on a link was held back because the draft has
 * edits. Three ways out, none of them the default: staying, saving and going, or dropping the
 * edits and going.
 */

export type LeaveDialogProps = {
  open: boolean;
  isSaving: boolean;
  onStay: () => void;
  onSaveAndLeave: () => void;
  onDiscardAndLeave: () => void;
};

export function LeaveDialog({
  open,
  isSaving,
  onStay,
  onSaveAndLeave,
  onDiscardAndLeave,
}: LeaveDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onStay();
      }}
      title="Leave without saving?"
      description="This agent has changes that have not been saved."
      dismissible={false}
      footer={
        <>
          <Button variant="ghost" onClick={onStay}>
            Stay here
          </Button>
          <Button variant="secondary" loading={isSaving} onClick={onSaveAndLeave}>
            Save and leave
          </Button>
          <Button variant="danger" onClick={onDiscardAndLeave}>
            Discard changes
          </Button>
        </>
      }
    >
      <Row gap="sm" align="start">
        <Icon icon={Alert01Icon} size="md" />
        <Text size="sm" tone="muted">
          Your edits stay in this tab until you leave it. Saving keeps the current settings in the
          history, so you can go back to them.
        </Text>
      </Row>
    </Dialog>
  );
}
