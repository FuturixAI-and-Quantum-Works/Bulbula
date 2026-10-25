"use client";

import { findProvider } from "@voxai/core";
import {
  Callout,
  DescriptionList,
  Field,
  Select,
  Stack,
  Text,
  type DescriptionItem,
} from "@voxai/ui";
import type { PhoneNumberOption } from "../../lib/agent-queries";
import { languageLabel } from "../../lib/agent-languages";
import { templateById } from "../../lib/agent-templates";
import type { SetupState } from "./setup-state";

/**
 * Step four: which carrier the calls go over, an optional number to answer, and a
 * last look at everything before the agent is created.
 *
 * Testing happens on the agent's own page straight after: it opens with the browser
 * test ready, where talking to the agent uses exactly what was saved here.
 */

export type SetupPhoneStepProps = {
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  carriers: readonly string[];
  numbers: readonly PhoneNumberOption[];
  appNames: readonly string[];
};

export function SetupPhoneStep({
  state,
  onChange,
  carriers,
  numbers,
  appNames,
}: SetupPhoneStepProps) {
  const abilities = [
    state.transfer === undefined ? null : "transfers to a person",
    state.calendar === undefined ? null : "books appointments",
    state.webSearch ? "searches the web" : null,
    ...appNames.map((name) => `uses ${name}`),
    state.toolIds.length === 0
      ? null
      : `${state.toolIds.length} custom ${state.toolIds.length === 1 ? "tool" : "tools"}`,
    state.knowledgeBaseIds.length === 0 ? null : "answers from your documents",
  ].filter((entry) => entry !== null);

  const summary: DescriptionItem[] = [
    { term: "Purpose", value: templateById(state.templateId).title },
    {
      term: "Language",
      value:
        state.secondLanguage === null
          ? languageLabel(state.language)
          : `${languageLabel(state.language)}, also ${languageLabel(state.secondLanguage)}`,
    },
    { term: "Voice", value: state.voice.voiceName ?? state.voice.voiceId },
    { term: "Greeting", value: state.greeting },
    { term: "Can", value: abilities.length === 0 ? "Talk" : abilities.join(", ") },
  ];

  return (
    <Stack gap="xl">
      {carriers.length === 0 ? (
        <Callout tone="warning" title="No phone provider connected">
          Connect Twilio, Vobiz or another carrier on the Connections page to place and take calls.
          You can still create the agent and talk to it in the browser.
        </Callout>
      ) : (
        <Field label="Phone provider" hint="The carrier this agent's calls go over." required>
          {(control) => (
            <Select
              {...control}
              value={state.telephonyProvider}
              onChange={(event) => onChange({ telephonyProvider: event.target.value })}
            >
              {carriers.map((carrier) => (
                <option key={carrier} value={carrier}>
                  {findProvider("telephony", carrier)?.name ?? carrier}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      <Field
        label="Answer calls on"
        hint="Optional. Incoming calls to this number reach the agent. It can place calls without one."
      >
        {(control) => (
          <Select
            {...control}
            value={state.inboundNumberId ?? ""}
            onChange={(event) =>
              onChange({ inboundNumberId: event.target.value === "" ? null : event.target.value })
            }
          >
            <option value="">No number for incoming calls</option>
            {numbers.map((number) => (
              <option key={number.id} value={number.id}>
                {number.label === null ? number.e164 : `${number.e164} (${number.label})`}
                {number.inboundAgentId === null ? "" : " — moves from another agent"}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Stack gap="sm">
        <Text size="sm" weight="medium">
          Review
        </Text>
        <DescriptionList items={summary} layout="columns" />
      </Stack>
    </Stack>
  );
}
