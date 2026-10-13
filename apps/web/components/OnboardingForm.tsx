"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Button, Callout, Field, Form, Icon, Input, Select } from "@voxai/ui";
import { createWorkspace } from "../app/onboarding/actions";
import { canonicalTimezone } from "../lib/timezones";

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
  /** Canonical IANA zones, resolved on the server so the list is identical to what it validates against. */
  timezones: readonly string[];
};

export function OnboardingForm({ nextPath, timezones }: OnboardingFormProps) {
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [timezone, setTimezone] = useState("UTC");
  /*
    Whether the user has picked a zone themselves.

    The browser's zone is read in an effect, not in the `useState` initializer: this
    component is also rendered on the server, where there is no browser zone, and an
    initializer that returned something different on each side would hydrate with a
    mismatch. Once the user has chosen, a late effect must not overwrite their choice.
  */
  const hasPickedTimezone = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (hasPickedTimezone.current) {
      return;
    }
    const browserZone = canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (timezones.includes(browserZone)) {
      setTimezone(browserZone);
    }
  }, [timezones]);

  async function handleSubmit(): Promise<void> {
    setServerError(null);
    if (name.trim() === "") {
      setNameError("Give the workspace a name.");
      nameRef.current?.focus();
      return;
    }
    setNameError(undefined);

    setIsSubmitting(true);
    const result = await createWorkspace(name, timezone);

    if (result.status === "error") {
      setIsSubmitting(false);
      setServerError(result.message);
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
    <Form noValidate onSubmit={() => void handleSubmit()}>
      <Field
        label="Workspace name"
        hint={nameError === undefined ? "Usually your company or team name." : undefined}
        error={nameError}
        required
      >
        {(control) => (
          <Input
            {...control}
            ref={nameRef}
            autoFocus
            placeholder="Acme Support"
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (nameError !== undefined && event.target.value.trim() !== "") {
                setNameError(undefined);
              }
            }}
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
            onChange={(event) => {
              hasPickedTimezone.current = true;
              setTimezone(event.target.value);
            }}
          >
            {timezones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {serverError === null ? null : (
        <Callout
          tone="danger"
          live
          icon={<Icon icon={AlertCircleIcon} size="sm" />}
          title={serverError}
        />
      )}

      <Button type="submit" variant="primary" size="lg" fullWidth loading={isSubmitting}>
        Create workspace
      </Button>
    </Form>
  );
}
