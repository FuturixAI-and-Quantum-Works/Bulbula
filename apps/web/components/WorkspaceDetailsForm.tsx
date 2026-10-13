"use client";

import { useState } from "react";
import { Button, Field, Form, HelpText, Input, Row, Select, Stack, toast } from "@voxai/ui";
import { updateWorkspaceDetails } from "../app/(dashboard)/settings/workspace/actions";

/**
 * The workspace's name, URL, and timezone.
 *
 * The timezone is the field that looks least important and matters most: a campaign's
 * calling window is measured in it, so a workspace left on the wrong zone rings people
 * at four in the morning and nobody understands why until they look here. Its hint says
 * so rather than describing what a timezone is.
 */

export type WorkspaceDetailsFormProps = {
  name: string;
  slug: string;
  timezone: string;
  /**
   * The zones the server will accept, resolved there so the options offered and the set
   * validated against are the same list. A browser whose zone database differs would
   * otherwise offer a choice the server rejects.
   */
  timezones: readonly string[];
};

export function WorkspaceDetailsForm({
  name: initialName,
  slug: initialSlug,
  timezone: initialTimezone,
  timezones,
}: WorkspaceDetailsFormProps) {
  const [name, setName] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const [timezone, setTimezone] = useState(initialTimezone);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);

  /**
   * Whether anything actually changed.
   *
   * The button stays disabled otherwise, so a save that would do nothing cannot be
   * submitted — which also means a "Saved" toast always corresponds to a real change.
   */
  const isDirty = name !== initialName || slug !== initialSlug || timezone !== initialTimezone;

  async function handleSubmit(): Promise<void> {
    setIsSubmitting(true);
    setError(null);
    setInvalidField(null);

    const result = await updateWorkspaceDetails({ name, slug, timezone });
    setIsSubmitting(false);

    if (result.status === "error") {
      setError(result.message);
      setInvalidField(result.field ?? null);
      return;
    }

    toast.success("Workspace updated");
  }

  return (
    <Form onSubmit={() => void handleSubmit()}>
      <Stack gap="lg">
        <Field
          label="Name"
          hint="Shown in the workspace switcher and on invitations."
          required
          {...(invalidField === "name" && error !== null ? { error } : {})}
        >
          {(control) => (
            <Input
              {...control}
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>

        <Field
          label="URL slug"
          hint="Lowercase letters, numbers, and hyphens. Changing it breaks existing links to this workspace."
          required
          {...(invalidField === "slug" && error !== null ? { error } : {})}
        >
          {(control) => (
            <Input
              {...control}
              value={slug}
              maxLength={48}
              // `off` on all three: a browser suggesting a previous workspace's slug
              // here is noise, and autocapitalisation would produce a value the
              // validator rejects on a phone.
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => setSlug(event.target.value)}
            />
          )}
        </Field>

        <Field
          label="Timezone"
          hint="Campaign calling windows are measured in this zone, so calls land at a reasonable local hour."
          required
          {...(invalidField === "timezone" && error !== null ? { error } : {})}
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

        {error !== null && invalidField === null ? (
          <HelpText tone="error" role="alert">
            {error}
          </HelpText>
        ) : null}

        <Row gap="sm" justify="end">
          <Button type="submit" variant="primary" loading={isSubmitting} disabled={!isDirty}>
            Save changes
          </Button>
        </Row>
      </Stack>
    </Form>
  );
}
