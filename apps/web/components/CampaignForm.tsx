"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Box,
  Button,
  Callout,
  Card,
  Checkbox,
  Field,
  Fieldset,
  Form,
  HelpText,
  Input,
  MultiSelect,
  Row,
  Select,
  Stack,
  Status,
  Text,
  toast,
  type MultiSelectOption,
} from "@voxai/ui";
import type { CallGuardrails, ParsedContactList } from "@voxai/core";
import { createCampaign } from "../app/(dashboard)/campaigns/actions";
import { describeCampaignPlan, describeCampaignPlanSentence } from "../lib/campaign-plan";
import { formatPhoneNumber } from "../lib/format";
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
 * ## Two columns, one sentence
 *
 * The form is long and the thing it commits to is one sentence: who gets called, from
 * where, how fast, how often, and when. The right column keeps that sentence and the
 * submit button in view while the left scrolls, so the consequence of each choice is
 * visible as it is made and the button never sits a screen below the field that is
 * blocking it.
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
    detail: "For a list you must reach. Every attempt is a real call on your carrier account.",
  },
] as const;

type RetryPresetValue = (typeof RETRY_PRESETS)[number]["value"];

/** What is still needed before the campaign can be created, in the order to fix it. */
function missingSteps(params: {
  readonly name: string;
  readonly agentId: string;
  readonly agentIsCallable: boolean;
  readonly contactCount: number;
}): readonly string[] {
  const missing: string[] = [];
  if (params.name.trim() === "") missing.push("Name the campaign");
  if (params.agentId === "") missing.push("Choose an agent");
  else if (!params.agentIsCallable) missing.push("Choose an agent that has a saved version");
  if (params.contactCount === 0) missing.push("Upload a contact list with at least one usable row");
  return missing;
}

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

  const numberOptions: readonly MultiSelectOption[] = useMemo(
    () =>
      numbers.map((number) => {
        const spaced = formatPhoneNumber(number.e164) ?? number.e164;
        return {
          value: number.id,
          textValue: number.label === null ? spaced : `${spaced} ${number.label}`,
          label: (
            <Text as="span" size="sm" mono>
              {spaced}
            </Text>
          ),
          description: number.label,
        };
      }),
    [numbers],
  );

  const contactCount = parsed?.contacts.length ?? 0;
  const missing = missingSteps({
    name,
    agentId,
    agentIsCallable: agent?.isCallable ?? false,
    contactCount,
  });
  const canSubmit = missing.length === 0;

  const planInput = {
    contactCount,
    numberCount: selectedNumberIds.length,
    concurrency,
    maxRetries: preset.maxRetries,
    retryGapsMinutes: preset.intervalsMinutes,
    guardrails: agent?.guardrails,
  };
  const plan = describeCampaignPlan(planInput);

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
      <Box className="grid grid-cols-1 gap-8 items-start lg:grid-cols-3">
        <Stack gap="lg" className="min-w-0 lg:col-span-2">
          <Card padding="lg">
            <Fieldset legend="Campaign">
              <Field
                label="Campaign name"
                hint="How you will recognise it in the list later. Include the month or the segment."
                required
              >
                {(control) => (
                  <Input
                    {...control}
                    autoFocus
                    placeholder="August renewals, India"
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
                      <option
                        key={candidate.id}
                        value={candidate.id}
                        disabled={!candidate.isCallable}
                      >
                        {candidate.isCallable
                          ? candidate.name
                          : // Shown but unselectable, with the reason inline: hiding it would
                            // leave a user hunting for an agent they know exists.
                            `${candidate.name} (no saved version yet)`}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              {/*
                The window, as soon as an agent is chosen and before the upload. Disclosure
                rather than a control: the hours belong to the agent.
              */}
              {agent === undefined ? null : (
                <CallingWindowNotice
                  guardrails={agent.guardrails}
                  agentName={agent.name}
                  contactsCarryTimezone={contactsCarryTimezone}
                />
              )}
            </Fieldset>
          </Card>

          <Card padding="lg">
            <Fieldset
              legend="Contacts"
              hint="Every row is checked before anything is created. Rows that cannot be used are listed with the reason and the line to fix."
            >
              <ContactUploadField onContactsChange={setParsed} />
            </Fieldset>
          </Card>

          <Card padding="lg">
            <Fieldset legend="How to dial">
              <Field
                label="Dial from"
                hint={
                  numbers.length === 0
                    ? "No numbers in this workspace yet, so the agent's telephony provider picks the caller ID. Import a number to control it."
                    : "Rotated across contacts when several are chosen, which spreads the traffic. A retry always comes from the number that called first. Leave empty to use the provider's default."
                }
              >
                {(control) => (
                  <MultiSelect
                    id={control.id}
                    aria-describedby={control["aria-describedby"]}
                    label="Dial from"
                    placeholder="Provider default number"
                    options={numberOptions}
                    value={selectedNumberIds}
                    onValueChange={setSelectedNumberIds}
                    renderSummary={(selected) => (
                      <Text as="span" size="sm" mono>
                        {selected
                          .map((option) => {
                            const number = numbers.find(
                              (candidate) => candidate.id === option.value,
                            );
                            return number === undefined
                              ? option.textValue
                              : (formatPhoneNumber(number.e164) ?? number.e164);
                          })
                          .join(", ")}
                      </Text>
                    )}
                  />
                )}
              </Field>

              <Field
                label="Retry policy"
                hint="Which outcomes get another attempt is fixed: no answer, busy, and a dropped connection. A number that failed outright is not retried, because it would fail the same way again."
              >
                {(control) => (
                  <Select
                    {...control}
                    value={retryPreset}
                    onChange={(event) => {
                      // The select's value is constrained to the preset list by its own
                      // options, and the lookup below falls back rather than trusting it,
                      // so no assertion is needed here.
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
                hint="The setting that decides whether a campaign works. Too high and the carrier rate-limits the traffic or flags it as spam, and the agent's own providers all slow down together. Start low."
              >
                {(control) => (
                  <Input
                    {...control}
                    type="number"
                    min={1}
                    max={100}
                    wrapperClassName="max-w-40"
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
            </Fieldset>
          </Card>

          <Card padding="lg">
            <Fieldset legend="When to start">
              <Checkbox
                label="Start dialling as soon as this is created"
                checked={startNow}
                onChange={(event) => setStartNow(event.target.checked)}
              />
              <HelpText>
                {startNow
                  ? "Calls begin as soon as the campaign is created, inside each person's calling window."
                  : "Left off, the campaign is saved as a draft and dials nothing until you start it."}
              </HelpText>
            </Fieldset>
          </Card>
        </Stack>

        {/*
          The summary rides along while the form scrolls. Below the form on a narrow
          screen, where there is no second column to put it in.
        */}
        <Box as="aside" className="min-w-0 lg:sticky lg:top-6" aria-label="Campaign summary">
          <Card padding="lg" variant="sunken">
            <Stack gap="lg">
              <Stack gap="sm">
                <Text eyebrow size="xs" tone="muted">
                  Summary
                </Text>
                <Text size="md" weight="medium">
                  {describeCampaignPlanSentence(planInput)}
                </Text>
              </Stack>

              <Stack gap="xs" as="ul" aria-label="What is needed">
                <ChecklistItem done={name.trim() !== ""}>Campaign named</ChecklistItem>
                <ChecklistItem done={agent !== undefined && agent.isCallable}>
                  {agent === undefined ? "Agent chosen" : `Agent: ${agent.name}`}
                </ChecklistItem>
                <ChecklistItem done={contactCount > 0}>
                  {contactCount > 0 ? `${plan.contacts} ready` : "Contacts uploaded"}
                </ChecklistItem>
              </Stack>

              {error === null ? null : (
                <Callout tone="danger" title="The campaign was not created" live>
                  {error}
                </Callout>
              )}

              <Stack gap="sm">
                <Button
                  type="submit"
                  variant="primary"
                  loading={isPending}
                  disabled={!canSubmit}
                  aria-describedby="campaign-submit-reason"
                >
                  {startNow ? "Create and start calling" : "Create draft campaign"}
                </Button>
                {/*
                  Why the button is off, in the words of what to do. A disabled button
                  with no reason is indistinguishable from a broken one.
                */}
                <HelpText id="campaign-submit-reason">
                  {canSubmit
                    ? startNow
                      ? "Calls start as soon as you create it."
                      : "Saved as a draft. Nothing is dialled until you start it."
                    : `To create it: ${missing.map((step) => step.toLowerCase()).join(", ")}.`}
                </HelpText>
                <Button variant="ghost" onClick={() => router.push("/campaigns")}>
                  Cancel
                </Button>
              </Stack>
            </Stack>
          </Card>
        </Box>
      </Box>
    </Form>
  );
}

function ChecklistItem({ done, children }: { done: boolean; children: React.ReactNode }) {
  return (
    <Row as="li" gap="sm" align="center" wrap={false}>
      <Status tone={done ? "success" : "neutral"} size="sm">
        <Text as="span" size="sm" tone={done ? "default" : "muted"}>
          {children}
        </Text>
      </Status>
    </Row>
  );
}
