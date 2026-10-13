"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, Field, Form, HelpText, Input, Stack, Textarea } from "@voxai/ui";
import { createAgent } from "../app/(dashboard)/agents/actions";

/**
 * Naming a new agent.
 *
 * Two fields and nothing else. Everything an agent actually needs — the voice, the
 * model, the prompt — is a decision made with the builder's help text in front of
 * you, so asking for any of it in a creation dialog means guessing before you have
 * read anything. The dialog's job is to get the user into the builder.
 *
 * The agent it creates is a draft: `agent.currentVersion` stays null until the
 * first save, and a draft cannot take a call. That is the honest state for an agent
 * with no voice chosen, and the list says "Draft" rather than implying it is live.
 */

export type CreateAgentDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function CreateAgentDialog({ open, onOpenChange }: CreateAgentDialogProps) {
  const router = useRouter();
  /*
    Ties the footer's submit button to the form it submits.

    `useId` rather than a module constant, because the list renders this dialog from
    two places — the header action and the empty state — and a shared literal id
    would put two elements with the same id in the DOM. `form=` then resolves to
    whichever the browser found first, so one of the two buttons would submit the
    other dialog's form.
  */
  const formId = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  /** Clears the fields, so reopening the dialog does not show the last attempt. */
  function reset(): void {
    setName("");
    setDescription("");
    setNameError(null);
    setFormError(null);
  }

  async function handleSubmit(): Promise<void> {
    setIsSubmitting(true);
    setNameError(null);
    setFormError(null);

    const result = await createAgent(name, description);

    if (result.status === "invalid") {
      setIsSubmitting(false);
      // Routed to the field that caused it where possible, so the message sits
      // next to the input the user has to change rather than in a summary above.
      setNameError(result.fieldErrors.name ?? null);
      if (result.fieldErrors.name === undefined) {
        setFormError(result.message);
      }
      return;
    }

    if (result.status === "error") {
      setIsSubmitting(false);
      setFormError(result.message);
      return;
    }

    /*
      Straight into the builder.

      `refresh` before `push` so the agent list behind the dialog reflects the new
      row when the user comes back to it — the action revalidated on the server, but
      the client's cached tree still holds the version without this agent. The
      pending state stays set, because navigating unmounts this component.
    */
    reset();
    router.refresh();
    router.push(`/agents/${result.agentId}`);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
        }
        onOpenChange(next);
      }}
      title="New agent"
      description="Name it now. The voice, the model, and what it says are all in the builder, with guidance for each."
      footer={
        <>
          <Button
            variant="ghost"
            disabled={isSubmitting}
            onClick={() => {
              reset();
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={isSubmitting}
            // The one failure the button can prevent outright, so it does rather
            // than letting the user submit and be told.
            disabled={name.trim() === ""}
          >
            Create agent
          </Button>
        </>
      }
    >
      {/*
        The submit button lives in the dialog's footer, outside this form's DOM
        subtree, so it reaches the form by `form={formId}` rather than by nesting.
        That keeps Enter-to-submit working from either field.
      */}
      <Form id={formId} onSubmit={() => void handleSubmit()}>
        <Stack gap="lg">
          <Field
            label="Name"
            hint="What this agent is for, in a few words. Unique within the workspace."
            required
            error={nameError ?? undefined}
          >
            {(control) => (
              <Input
                {...control}
                autoFocus
                placeholder="Order support"
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>

          <Field
            label="Description"
            hint="Optional. Shown in the agent list, never spoken to a caller."
          >
            {(control) => (
              <Textarea
                {...control}
                rows={2}
                maxLength={500}
                placeholder="Answers questions about order status and delivery windows."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>

          {formError === null ? null : (
            <HelpText tone="error" role="alert">
              {formError}
            </HelpText>
          )}
        </Stack>
      </Form>
    </Dialog>
  );
}
