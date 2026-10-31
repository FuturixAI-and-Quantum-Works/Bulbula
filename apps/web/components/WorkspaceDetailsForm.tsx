"use client";

import { useEffect, useState } from "react";
import {
  Button,
  Callout,
  Divider,
  Field,
  Form,
  Icon,
  Input,
  Row,
  Select,
  Stack,
  Status,
  toast,
} from "@voxai/ui";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { updateWorkspaceDetails } from "../app/(dashboard)/settings/workspace/actions";
import { ZoneClock } from "./ZoneClock";

/**
 * The workspace's name, URL, and timezone.
 *
 * The timezone is the field that looks least important and matters most: a campaign's
 * calling window is measured in it, so a workspace left on the wrong zone rings people
 * at four in the morning and nobody understands why until they look here. Its hint says
 * so rather than describing what a timezone is.
 *
 * ## Unsaved changes
 *
 * The footer says which state the form is in, in words: "Unsaved changes" with a warning
 * dot, or "All changes saved". Save stays disabled until something differs from what is
 * stored, so a "Saved" toast always corresponds to a real change, and Discard puts the
 * stored values back. Leaving the page with edits pending asks the browser to confirm.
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
  name: savedName,
  slug: savedSlug,
  timezone: savedTimezone,
  timezones,
}: WorkspaceDetailsFormProps) {
  const [name, setName] = useState(savedName);
  const [slug, setSlug] = useState(savedSlug);
  const [timezone, setTimezone] = useState(savedTimezone);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);

  const isDirty = name !== savedName || slug !== savedSlug || timezone !== savedTimezone;

  useEffect(() => {
    if (!isDirty) {
      return;
    }
    // The browser shows its own generic prompt; the string is ignored by modern ones,
    // but setting `returnValue` is what triggers it.
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  function handleDiscard(): void {
    setName(savedName);
    setSlug(savedSlug);
    setTimezone(savedTimezone);
    setError(null);
    setInvalidField(null);
  }

  async function handleSubmit(): Promise<void> {
    if (name.trim() === "") {
      setError("Give the workspace a name.");
      setInvalidField("name");
      return;
    }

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

  const fieldError = (field: string) =>
    invalidField === field && error !== null ? error : undefined;

  return (
    <Form noValidate onSubmit={() => void handleSubmit()}>
      <Stack gap="lg">
        <Field
          label="Name"
          hint={fieldError("name") === undefined ? "Shown in the workspace switcher." : undefined}
          error={fieldError("name")}
          required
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
          hint={
            fieldError("slug") === undefined
              ? "Lowercase letters, numbers, hyphens. Changing it breaks existing links."
              : undefined
          }
          error={fieldError("slug")}
          required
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
          hint={
            fieldError("timezone") === undefined
              ? "Campaign calling windows are measured in this zone."
              : undefined
          }
          error={fieldError("timezone")}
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

        <ZoneClock timezone={timezone} />
      </Stack>

      {error !== null && invalidField === null ? (
        <Callout
          tone="danger"
          live
          icon={<Icon icon={AlertCircleIcon} size="sm" />}
          title={error}
        />
      ) : null}

      <Divider subtle />

      <Row gap="md" justify="between">
        {isDirty ? (
          <Status tone="warning">Unsaved changes</Status>
        ) : (
          <Status tone="neutral">All changes saved</Status>
        )}
        <Row gap="sm" wrap={false}>
          {isDirty ? (
            <Button variant="ghost" onClick={handleDiscard} disabled={isSubmitting}>
              Discard
            </Button>
          ) : null}
          <Button type="submit" variant="primary" loading={isSubmitting} disabled={!isDirty}>
            Save changes
          </Button>
        </Row>
      </Row>
    </Form>
  );
}
