"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, Form, HelpText, Input, Select, Stack } from "@voxai/ui";
import { createWorkspace } from "../app/onboarding/actions";

/**
 * Naming the first workspace.
 *
 * Two fields, and the second one matters more than it looks. The timezone is what a
 * campaign's calling window is measured in, so a workspace left on the wrong one will
 * call people at four in the morning and nobody will understand why. Defaulting it
 * from the browser is the difference between a setting people get right without
 * thinking and one they discover later.
 */

export type OnboardingFormProps = {
  /** Where to go once the workspace exists. Already validated by the caller. */
  nextPath: string;
  /** IANA zones, resolved on the server so the list is identical to what it validates against. */
  timezones: readonly string[];
};

export function OnboardingForm({ nextPath, timezones }: OnboardingFormProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  /*
    The browser's own zone as the initial value.

    `useState` with an initializer function rather than a plain call: this reads a
    browser API, and evaluating it during a server render would throw. The lazy form
    means it only runs on the client, on first mount.

    Falls back to UTC, which is also the column's default, so the two agree.
  */
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC",
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(): Promise<void> {
    setIsSubmitting(true);
    setError(null);

    const result = await createWorkspace(name, timezone);

    if (result.status === "error") {
      setIsSubmitting(false);
      setError(result.message);
      return;
    }

    /*
      `refresh` before `push`.

      The action changed the session's active organization on the server, and the
      client's cached router entries still hold the version of the tree that had no
      workspace. Pushing without refreshing can land on a cached shell that redirects
      straight back here, which reads as the form silently failing. The pending state
      stays set, because the navigation unmounts this component.
    */
    router.refresh();
    router.push(nextPath);
  }

  return (
    <Form onSubmit={() => void handleSubmit()}>
      <Stack gap="lg">
        <Field
          label="Workspace name"
          hint="Usually your company or team name. You can change it later."
          required
        >
          {(control) => (
            <Input
              {...control}
              autoFocus
              placeholder="Acme Support"
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>

        <Field
          label="Timezone"
          hint="Campaign calling windows are measured in this zone, so calls land at a reasonable hour."
          required
        >
          {(control) => (
            <Select
              {...control}
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
            >
              {timezones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {error === null ? null : (
          <HelpText tone="error" role="alert">
            {error}
          </HelpText>
        )}

        <Button
          type="submit"
          variant="primary"
          fullWidth
          loading={isSubmitting}
          // A workspace with no name is the one failure the button can prevent
          // outright, so it does, rather than letting the user submit and be told.
          disabled={name.trim() === ""}
        >
          Create workspace
        </Button>
      </Stack>
    </Form>
  );
}
