"use client";

import Link from "next/link";
import { Alert02Icon, InformationCircleIcon, PlugSocketIcon } from "@hugeicons/core-free-icons";
import { findProvider } from "@voxai/core";
import { Callout, ChoiceList, Field, Icon, Row, Select, Stack, Text, TextLink } from "@voxai/ui";
import type { PhoneNumberOption } from "../../lib/agent-queries";
import { formatPhoneNumber } from "../../lib/format";
import type { SetupState } from "./setup-state";

/**
 * Step five: which carrier the calls go over, and an optional number that answers.
 *
 * A number already answering as another agent is offered too, and says so on its row:
 * choosing it moves the number to this agent, and finding that out afterwards would leave
 * the other agent silent.
 */

export type SetupPhoneStepProps = {
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  carriers: readonly string[];
  numbers: readonly PhoneNumberOption[];
};

export function SetupPhoneStep({ state, onChange, carriers, numbers }: SetupPhoneStepProps) {
  return (
    <Stack gap="md">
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

      <ChoiceList
        label="Answer calls on"
        density="dense"
        value={state.inboundNumberId ?? ""}
        onChange={(value) => onChange({ inboundNumberId: value === "" ? null : value })}
        options={[
          {
            value: "",
            title: (
              <Text as="span" size="sm">
                No number for incoming calls
              </Text>
            ),
            description: "It can still place calls.",
          },
          ...numbers.map((number) => ({
            value: number.id,
            title: (
              <Text as="span" mono>
                {formatPhoneNumber(number.e164) ?? number.e164}
              </Text>
            ),
            description: number.label ?? undefined,
            note:
              number.inboundAgentId === null ? (
                "Not in use"
              ) : (
                <Text as="span" size="xs" tone="warning">
                  <Row as="span" gap="xs" align="center" wrap={false}>
                    <Icon icon={Alert02Icon} size="sm" />
                    {`Moves from ${number.inboundAgentName ?? "another agent"}`}
                  </Row>
                </Text>
              ),
          })),
        ]}
      />

      <Text size="sm" className="px-2">
        <TextLink as={Link} href="/numbers" tone="accent">
          <Row as="span" gap="xs" align="center" wrap={false}>
            <Icon icon={PlugSocketIcon} size="sm" />
            Connect a carrier number
          </Row>
        </TextLink>
      </Text>

      <Row gap="xs" align="center" wrap={false} className="px-2">
        <Icon icon={InformationCircleIcon} size="sm" />
        <Text size="xs" tone="subtle">
          The test call runs in your browser, so no carrier is needed to try the agent.
        </Text>
      </Row>
    </Stack>
  );
}
