"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Callout,
  Card,
  Checkbox,
  Field,
  Fieldset,
  Form,
  HelpText,
  Input,
  Row,
  Select,
  Stack,
  Text,
  toast,
} from "@voxai/ui";
import type { CallGuardrails, ParsedContactList } from "@voxai/core";
import { createCampaign } from "../app/(dashboard)/campaigns/actions";
import { ContactUploadField } from "./ContactUploadField";
import { CallingWindowNotice } from "./CallingWindowNotice";

/**
 * Creating a campaign.
 *
 * Four decisions, in the order they matter: which agent, who to call, how hard to
 * retry, and whether to start now. The calling window is deliberately *not* a fifth —
 * it belongs to the agent because it is a legal constraint rather than a per-batch
 * preference, so this form discloses it rather than offering it. See
 * `CallingWindowNotice`.
 *
 * ## Why the agent is chosen first
 *
 * The agent decides the calling window, and the window is the thing most likely to
 * make a campaign behave unexpectedly. Choosing the agent first means the window is on
 * screen before the user commits to a contact list, rather than being discovered after
 * the upload.
 */

/** An agent this campaign could run, with what the form needs to describe it. */
export type CampaignFormAgent = {
  readonly id: string;
  readonly name: string;
  /**
   * The agent's guardrails, already parsed from its pinned version's config.
   *
   * Parsed on the server rather than here: the column is `jsonb` and the
   * `$type<AgentConfig>()` annotation is a compile-time claim the database does not
   * enforce, so the boundary parse belongs where the row is read.
   */
  readonly guardrails: CallGuardrails;
  /** False when the agent has no saved version and therefore cannot place calls. */
  readonly isCallable: boolean;
};

/** One of the workspace's numbers, for the from-number picker. */
export type CampaignFormNumber = {
  readonly id: string;
  readonly e164: string;
  readonly label: string | null;
};

export type CampaignFormProps = {
  agents: readonly CampaignFormAgent[];
  numbers: readonly CampaignFormNumber[];
};

/**
 * Retry presets.
 *
 * Offered as three named choices rather than as two free-number fields, because the
 * interesting part of a retry policy is not the numbers — it is whether the second
 * attempt lands at a genuinely different time of day from the first.
 * `retryConfigSchema` makes that point about its own defaults, and a user typing "5"
 * and "5" into a pair of boxes gets three voicemails from the same machine.
 */
const RETRY_PRESETS = [
  {
    value: "none",
    label: "Call once",
    maxRetries: 0,
    intervalsMinutes: [45],
    detail: "No retries. Anyone who does not answer is not called again.",
  },
  {
    value: "standard",
    label: "Retry twice, spread over a day",
    maxRetries: 2,
    intervalsMinutes: [45, 240],
    detail:
      "45 minutes, then 4 hours. The second attempt lands at a different time of day, so it does not reach the same voicemail.",
  },
  {
    value: "persistent",
    label: "Retry four times, over two days",
    maxRetries: 4,
    intervalsMinutes: [45, 240, 1_440, 2_880],
    detail: "For a list you must reach. Costs carrier fees on every attempt.",
  },
] as const;

type RetryPresetValue = (typeof RETRY_PRESETS)[number]["value"];

export function CampaignForm({ agents, numbers }: CampaignFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState("");
  const [selectedNumberIds, setSelectedNumberIds] = useState<readonly string[]>([]);
  const [concurrency, setConcurrency] = useState(10);
  const [retryPreset, setRetryPreset] = useState<RetryPresetValue>("standard");
  const [parsed, setParsed] = useState<ParsedContactList | null>(null);
  const [startNow, setStartNow] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const agent = agents.find((candidate) => candidate.id === agentId);
  const preset =
    RETRY_PRESETS.find((candidate) => candidate.value === retryPreset) ?? RETRY_PRESETS[1];

  /**
   * Whether any uploaded contact carried a timezone.
   *
   * Drives the window notice's warning about a single-zone fallback. Read from the
   * parsed variables rather than from the column list, because a column that exists
   * but is empty on every row is the same situation as no column at all.
   */
  const contactsCarryTimezone = useMemo(() => {
    if (parsed === null) return undefined;
    return parsed.contacts.some((contact) =>
      ["timezone", "timeZone", "tz", "time_zone"].some(
        (key) => (contact.variables[key] ?? "").trim() !== "",
      ),
    );
  }, [parsed]);

  const contactCount = parsed?.contacts.length ?? 0;
  const canSubmit =
    name.trim() !== "" && agent !== undefined && agent.isCallable && contactCount > 0;

  function handleSubmit(): void {
    setError(null);
    if (!canSubmit || agent === undefined || parsed === null) return;

    startTransition(async () => {
      const result = await createCampaign({
        name: name.trim(),
        agentId: agent.id,
        fromNumberIds: selectedNumberIds,
        concurrency,
        maxRetries: preset.maxRetries,
        intervalsMinutes: [...preset.intervalsMinutes],
        contacts: parsed.contacts.map(({ toNumber, variables, referenceId }) =>
          referenceId === undefined
            ? { toNumber, variables }
            : { toNumber, variables, referenceId },
        ),
        startNow,
      });

      if (result.status === "error") {
        setError(result.message);
        return;
      }

      toast.success(startNow ? "Campaign started." : "Campaign created as a draft.");
      // `refresh` before `push` so the campaigns list is not served from a cache that
      // predates this campaign.
      router.refresh();
      router.push(`/campaigns/${result.campaignId}`);
    });
  }

  // An agent is required before anything else is worth filling in, so a workspace with
  // none gets told what to do rather than a form it cannot complete.
  if (agents.length === 0) {
    return (
      <Callout tone="warning" title="No callable agent yet">
        A campaign needs an agent with a saved version to place its calls. Create one, save it, then
        come back.
      </Callout>
    );
  }

  return (
    <Form onSubmit={handleSubmit}>
      <Fieldset legend="What this campaign is">
        <Field
          label="Campaign name"
          hint="How you will recognise it in the list later. Include the month or the segment."
          required
        >
          {(control) => (
            <Input
              {...control}
              autoFocus
              placeholder="August renewals — India"
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>

        <Field
          label="Agent"
          hint="The agent decides the prompt, the voice, and the hours calls may go out in."
          required
        >
          {(control) => (
            <Select
              {...control}
              placeholder="Choose an agent"
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
            >
              {agents.map((candidate) => (
                <option key={candidate.id} value={candidate.id} disabled={!candidate.isCallable}>
                  {candidate.isCallable
                    ? candidate.name
                    : // Shown but unselectable, with the reason inline: hiding it would
                      // leave a user hunting for an agent they know exists.
                      `${candidate.name} — no saved version yet`}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {/*
          The window, as soon as an agent is chosen and before the upload. Disclosure
          rather than a control — the hours belong to the agent.
        */}
        {agent === undefined ? null : (
          <CallingWindowNotice
            guardrails={agent.guardrails}
            agentName={agent.name}
            contactsCarryTimezone={contactsCarryTimezone}
          />
        )}
      </Fieldset>

      <Fieldset
        legend="Who to call"
        hint="Every row is checked before anything is dialled, and any row that cannot be used is listed with its line number."
      >
        <ContactUploadField onContactsChange={setParsed} />
      </Fieldset>

      <Fieldset legend="How to dial">
        <Field
          label="Retry policy"
          hint="Which outcomes get another attempt is fixed: no answer, busy, and a dropped connection. A number that failed outright is not retried, because it fails the same way and still costs carrier fees."
        >
          {(control) => (
            <Select
              {...control}
              value={retryPreset}
              onChange={(event) => {
                // The select's value is constrained to the preset list by its own
                // options, and the lookup below falls back rather than trusting it, so
                // no assertion is needed here.
                const chosen = RETRY_PRESETS.find(
                  (candidate) => candidate.value === event.target.value,
                );
                if (chosen !== undefined) setRetryPreset(chosen.value);
              }}
            >
              {RETRY_PRESETS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <HelpText>{preset.detail}</HelpText>

        <Field
          label="Calls at once"
          hint="The setting that decides whether a campaign works. Too high and the carrier rate-limits the traffic or flags it as spam, and the agent's own providers all slow down together. Ten is a conservative start."
        >
          {(control) => (
            <Input
              {...control}
              type="number"
              min={1}
              max={100}
              value={String(concurrency)}
              onChange={(event) => {
                const next = Number.parseInt(event.target.value, 10);
                // Clamped rather than rejected: the schema bounds this 1-100 and a
                // form that refuses on submit for a number the user can see is worse
                // than one that holds the bound as they type.
                setConcurrency(Number.isNaN(next) ? 1 : Math.min(Math.max(next, 1), 100));
              }}
            />
          )}
        </Field>

        {numbers.length === 0 ? (
          <Callout tone="info" title="No numbers to dial from">
            This campaign will use whatever number the agent's telephony provider defaults to. Add a
            number to control the caller ID people see.
          </Callout>
        ) : (
          <Stack gap="xs">
            <Text size="sm" weight="medium">
              Dial from
            </Text>
            <Text size="xs" tone="muted">
              Rotated across contacts when several are chosen, which spreads the traffic rather than
              concentrating it on one number. A retry of the same contact always comes from the
              number that called them first.
            </Text>
            <Card padding="sm" elevation="sunken">
              <Stack gap="none">
                {numbers.map((number) => (
                  <Checkbox
                    key={number.id}
                    label={number.label === null ? number.e164 : `${number.e164} · ${number.label}`}
                    checked={selectedNumberIds.includes(number.id)}
                    onChange={(event) =>
                      setSelectedNumberIds((current) =>
                        event.target.checked
                          ? [...current, number.id]
                          : current.filter((id) => id !== number.id),
                      )
                    }
                  />
                ))}
              </Stack>
            </Card>
          </Stack>
        )}
      </Fieldset>

      <Fieldset legend="When to start">
        <Checkbox
          label="Start dialling as soon as this is created"
          checked={startNow}
          onChange={(event) => setStartNow(event.target.checked)}
        />
        <HelpText>
          {startNow
            ? // The consequence, in people. This is the last point before real phones ring.
              contactCount === 0
              ? "Upload a contact list first."
              : `${contactCount.toLocaleString("en-US")} ${contactCount === 1 ? "person" : "people"} will start receiving calls within their calling window.`
            : "Left off, the campaign is saved as a draft and dials nothing until you start it."}
        </HelpText>
      </Fieldset>

      {error === null ? null : (
        <Callout tone="danger" title="The campaign was not created" live>
          {error}
        </Callout>
      )}

      <Row gap="sm" align="center">
        <Button type="submit" variant="primary" loading={isPending} disabled={!canSubmit}>
          {startNow ? "Create and start calling" : "Create draft campaign"}
        </Button>
        <Button variant="ghost" onClick={() => router.push("/campaigns")}>
          Cancel
        </Button>
      </Row>
    </Form>
  );
}
