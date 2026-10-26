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
  SegmentedControl,
  Select,
  Stack,
  Status,
  Text,
  Textarea,
  TextLink,
  toast,
  type MultiSelectOption,
} from "@voxai/ui";
import Link from "next/link";
import type {
  CallGuardrails,
  CampaignOutcome,
  CollectField,
  ParsedContactList,
} from "@voxai/core";
import { createCampaign } from "../app/(dashboard)/campaigns/actions";
import { CampaignOutcomesEditor } from "./CampaignOutcomesEditor";
import { CollectFieldsEditor } from "./CollectFieldsEditor";
import { describeCampaignPlan, describeCampaignPlanSentence } from "../lib/campaign-plan";
import { formatPhoneNumber } from "../lib/format";
import { ContactUploadField } from "./ContactUploadField";
import { CallingWindowNotice } from "./CallingWindowNotice";

/**
 * Creating a campaign.
 *
 * Which agent, who to call, what the calls are for and what to bring back, how hard to
 * retry, and whether to start now. The brief (goal, fields to collect, outcomes) is
 * optional: a campaign without one reads the agent's own prompt to the list, as campaigns
 * always did, and its results show only how each call ended on the line.
 *
 * The calling window is deliberately *not* among the choices —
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

/** A saved contact list the campaign could call instead of an upload. */
export type CampaignFormAudience = {
  readonly id: string;
  readonly name: string;
  readonly contactCount: number;
  readonly columns: readonly string[];
};

export type CampaignFormProps = {
  agents: readonly CampaignFormAgent[];
  numbers: readonly CampaignFormNumber[];
  audiences: readonly CampaignFormAudience[];
};

/** Where the campaign's contacts come from. */
type ContactSource = "upload" | "saved";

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
  if (params.contactCount === 0) {
    missing.push("Upload a contact list with at least one usable row, or choose a saved one");
  }
  return missing;
}

export function CampaignForm({ agents, numbers, audiences }: CampaignFormProps) {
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
  const [goal, setGoal] = useState("");
  const [fields, setFields] = useState<readonly CollectField[]>([]);
  const [outcomes, setOutcomes] = useState<readonly CampaignOutcome[]>([]);
  const [contactSource, setContactSource] = useState<ContactSource>("upload");
  const [audienceId, setAudienceId] = useState("");
  const [saveList, setSaveList] = useState(false);
  const [listName, setListName] = useState("");

  const audience =
    contactSource === "saved"
      ? audiences.find((candidate) => candidate.id === audienceId)
      : undefined;

  /** The contact list's columns, which the goal can name as `{column}`. */
  const columns = useMemo(() => {
    if (contactSource === "saved") return audience?.columns ?? [];
    return parsed === null ? [] : Object.keys(parsed.contacts[0]?.variables ?? {});
  }, [contactSource, audience, parsed]);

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

  const contactCount =
    contactSource === "saved" ? (audience?.contactCount ?? 0) : (parsed?.contacts.length ?? 0);
  const namedFields = fields.filter((field) => field.label.trim() !== "").length;
  const namedOutcomes = outcomes.filter((outcome) => outcome.label.trim() !== "").length;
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
    if (!canSubmit || agent === undefined) return;
    const usesSaved = contactSource === "saved";
    if (!usesSaved && parsed === null) return;
    if (!usesSaved && saveList && listName.trim() === "") {
      setError("Name the list to save it, or untick saving it.");
      return;
    }

    startTransition(async () => {
      const result = await createCampaign({
        name: name.trim(),
        agentId: agent.id,
        fromNumberIds: selectedNumberIds,
        concurrency,
        maxRetries: preset.maxRetries,
        intervalsMinutes: [...preset.intervalsMinutes],
        contacts:
          usesSaved || parsed === null
            ? []
            : parsed.contacts.map(({ toNumber, variables, referenceId }) =>
                referenceId === undefined
                  ? { toNumber, variables }
                  : { toNumber, variables, referenceId },
              ),
        audienceId: usesSaved ? audienceId : null,
        saveListAs: !usesSaved && saveList ? listName.trim() : null,
        brief: {
          goal: goal.trim(),
          // A row left with no name is an unfinished thought, not a field to collect.
          fields: fields.filter((field) => field.label.trim() !== ""),
          outcomes: outcomes.filter((outcome) => outcome.label.trim() !== ""),
        },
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
              <HelpText>
                The agent brings the voice, the language and its tools.{" "}
                <TextLink as={Link} href="/agents/new" tone="accent" variant="inline">
                  Create an agent for this campaign
                </TextLink>
                , then come back and choose it.
              </HelpText>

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
              {audiences.length === 0 ? null : (
                <SegmentedControl<ContactSource>
                  label="Where the contacts come from"
                  options={[
                    { value: "upload", label: "Upload a list" },
                    { value: "saved", label: "Use a saved list" },
                  ]}
                  value={contactSource}
                  onChange={setContactSource}
                />
              )}

              {contactSource === "saved" ? (
                <Field
                  label="Contact list"
                  hint="Its contacts are copied into this campaign, so changing the list later does not change who this campaign calls."
                  required
                >
                  {(control) => (
                    <Select
                      {...control}
                      placeholder="Choose a list"
                      value={audienceId}
                      onChange={(event) => setAudienceId(event.target.value)}
                    >
                      {audiences.map((list) => (
                        <option key={list.id} value={list.id}>
                          {`${list.name} · ${list.contactCount} ${list.contactCount === 1 ? "contact" : "contacts"}`}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ) : (
                <>
                  <ContactUploadField onContactsChange={setParsed} />
                  <Checkbox
                    label="Also save this list, to call again in another campaign"
                    checked={saveList}
                    onChange={(event) => setSaveList(event.target.checked)}
                  />
                  {saveList ? (
                    <Field label="List name" required>
                      {(control) => (
                        <Input
                          {...control}
                          placeholder="Overdue EMIs, October"
                          maxLength={120}
                          value={listName}
                          onChange={(event) => setListName(event.target.value)}
                        />
                      )}
                    </Field>
                  ) : null}
                </>
              )}
            </Fieldset>
          </Card>

          <Card padding="lg">
            <Fieldset
              legend="What the calls are for"
              hint="Added to the agent's own instructions on every call this campaign places. Say what to achieve, what to say, and what to avoid."
            >
              <Field label="Goal and script">
                {(control) => (
                  <Textarea
                    {...control}
                    rows={6}
                    maxLength={4000}
                    placeholder={
                      "Remind {name} that their EMI of {amount_due} was due on {due_date}. Ask when they can pay, and offer to send a payment link. If they dispute it, note why and say a colleague will call back. Never threaten or mention penalties."
                    }
                    value={goal}
                    onChange={(event) => setGoal(event.target.value)}
                  />
                )}
              </Field>
              <HelpText>
                {columns.length === 0
                  ? "Each column of your contact list can be used here as {column}, filled in for every person."
                  : `Columns from your list you can use: ${columns.map((column) => `{${column}}`).join(", ")}.`}
              </HelpText>
            </Fieldset>
          </Card>

          <Card padding="lg">
            <Fieldset
              legend="What to collect"
              hint="The answers each call should come back with. The agent asks for them in conversation, and each one becomes a column in the campaign's results."
            >
              <CollectFieldsEditor value={fields} onChange={setFields} />
            </Fieldset>
          </Card>

          <Card padding="lg">
            <Fieldset
              legend="Outcomes"
              hint="How a call can end. Each call is sorted into one after it ends, and the ones that count as a success make the success rate."
            >
              <CampaignOutcomesEditor value={outcomes} onChange={setOutcomes} />
            </Fieldset>
          </Card>

          <Card padding="lg">
            <Fieldset legend="Calling">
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
                label="Try again"
                hint="People who did not answer, were busy, or got cut off are called again. A number that failed outright is not, because it would fail the same way again."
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
                  {contactCount > 0 ? `${plan.contacts} ready` : "Contacts chosen"}
                </ChecklistItem>
                <ChecklistItem done={goal.trim() !== ""}>
                  {goal.trim() === "" ? "Goal written (optional)" : "Goal written"}
                </ChecklistItem>
                <ChecklistItem done={namedFields > 0}>
                  {namedFields === 0
                    ? "Fields to collect (optional)"
                    : `${namedFields} ${namedFields === 1 ? "field" : "fields"} to collect`}
                </ChecklistItem>
                <ChecklistItem done={namedOutcomes > 0}>
                  {namedOutcomes === 0
                    ? "Outcomes (optional)"
                    : `${namedOutcomes} ${namedOutcomes === 1 ? "outcome" : "outcomes"}`}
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
