"use client";

import { useState } from "react";
import {
  Button,
  Card,
  Dialog,
  Field,
  HelpText,
  Input,
  Row,
  Stack,
  Text,
  toast,
} from "@voxai/ui";
import { deleteWorkspace } from "../app/(dashboard)/settings/workspace/actions";

/**
 * Deleting the workspace.
 *
 * ## Why the confirmation is typing the name
 *
 * This is the most destructive action in the product: it takes every agent, call,
 * recording, phone number, knowledge base, and provider credential with it. A two-button
 * "are you sure" is dismissed reflexively, and the muscle memory for confirming a dialog
 * is the same muscle memory that opened it by accident. Typing the workspace's name
 * cannot be done by reflex — it requires reading what is about to be destroyed and
 * naming it.
 *
 * The check is repeated on the server, where it is the actual control. This one is
 * friction; that one is enforcement.
 *
 * ## What the copy has to say
 *
 * Exactly what is destroyed, in the order a user would miss it. "This cannot be undone"
 * on its own does not answer the question people actually have, which is whether their
 * call recordings are gone too. They are.
 */

export type DeleteWorkspaceDialogProps = {
  /** The name that must be typed, and the thing being deleted. */
  workspaceName: string;
  /**
   * Whether this workspace has billing history.
   *
   * The ledger references the workspace with `onDelete: "restrict"` because it is the
   * financial record, so deletion is refused while any entry exists. Known here so the
   * dialog can say so up front rather than after a failed attempt.
   */
  hasBillingHistory: boolean;
};

export function DeleteWorkspaceDialog({
  workspaceName,
  hasBillingHistory,
}: DeleteWorkspaceDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Trimmed, so a trailing space from a paste is not a mismatch, and case-sensitive,
  // because the exactness is the point of the exercise.
  const matches = confirmation.trim() === workspaceName;

  async function handleDelete(): Promise<void> {
    setIsDeleting(true);
    setError(null);

    const result = await deleteWorkspace({ confirmation });

    /*
      No success branch, deliberately.

      The action ends in a `redirect`, which throws in a server action and unwinds — so
      nothing after the await runs on success and this component unmounts with the page.
      Only a failure returns, which is why the pending state is cleared here rather than
      in a `finally` that would never see the happy path.
    */
    setIsDeleting(false);

    if (result.status === "error") {
      setError(result.message);
      toast.error("Workspace not deleted", { description: result.message });
    }
  }

  return (
    <>
      {/*
        `danger` tone rather than a plain card. This is the one region on the page where
        every control is irreversible, and the border is what separates it from the
        ordinary settings above rather than leaving a delete button in the same visual
        rhythm as "Save changes".
      */}
      <Card elevation="flat" tone="danger">
        <Stack gap="md">
          <Stack gap="xs">
            <Text size="sm" weight="semibold">
              Delete this workspace
            </Text>
            <Text size="sm" prose>
              Deleting {workspaceName} removes every agent, call, recording, phone number,
              knowledge base, and provider credential it owns. Nothing can be recovered
              afterwards, including the encrypted provider keys.
            </Text>
          </Stack>

          {hasBillingHistory ? (
            <HelpText>
              This workspace has billing history, which VoxAI keeps as a financial record,
              so it cannot be deleted here. Contact support to close the account.
            </HelpText>
          ) : null}

          <Row justify="end">
            <Button
              variant="danger"
              disabled={hasBillingHistory}
              onClick={() => {
                // Reset on open rather than on close, so a half-typed name from a
                // previous attempt is never sitting in the field with the button live.
                setConfirmation("");
                setError(null);
                setIsOpen(true);
              }}
            >
              Delete workspace
            </Button>
          </Row>
        </Stack>
      </Card>

      <Dialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title={`Delete ${workspaceName}?`}
        description="This cannot be undone."
        // Not dismissible by Escape or an outside click. Everywhere else that is
        // unhelpful friction; here an accidental dismissal is the *safe* outcome, but a
        // stray click while reading the consequences should not be what resolves a
        // dialog this consequential in either direction.
        dismissible={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsOpen(false)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={isDeleting}
              disabled={!matches}
              onClick={() => void handleDelete()}
            >
              Delete permanently
            </Button>
          </>
        }
      >
        <Stack gap="lg">
          <Text size="sm" prose>
            Every agent, call, recording, phone number, knowledge base, and provider
            credential in this workspace will be deleted. Anyone you have invited will lose
            access immediately.
          </Text>

          <Field
            label={`Type ${workspaceName} to confirm`}
            hint="This has to match exactly."
            required
            {...(error !== null ? { error } : {})}
          >
            {(control) => (
              <Input
                {...control}
                value={confirmation}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            )}
          </Field>
        </Stack>
      </Dialog>
    </>
  );
}
