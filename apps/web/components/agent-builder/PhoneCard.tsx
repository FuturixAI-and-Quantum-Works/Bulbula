"use client";

import Link from "next/link";
import { audioProfileFor, findProvider, telephonyProviders } from "@voxai/core";
import {
  Badge,
  Field,
  HelpText,
  Row,
  SectionCard,
  Select,
  Stack,
  Status,
  Text,
  TextLink,
} from "@voxai/ui";
import { guided, TELEPHONY_GUIDANCE } from "../../lib/agent-guidance";
import type { PhoneNumberOption } from "../../lib/agent-queries";
import { EDITOR_CARD_LABELS } from "./editor-places";
import type { ConfigUpdate } from "./use-agent-draft";

/**
 * Phone: the carrier the agent calls through and the number that rings it.
 *
 * The call limits, recording, voicemail and the calling window are in Advanced settings.
 *
 * The audio profile is shown read-only beside the carrier, because it is derived rather than
 * chosen: `audioProfileFor` is what the engine reads to pick its transcode path, and getting
 * it wrong produces audio that is technically flowing and completely unintelligible.
 * Surfacing it makes a mismatch diagnosable instead of mysterious.
 */

export type PhoneCardProps = {
  agentId: string;
  telephonyProvider: string;
  updateConfig: ConfigUpdate;
  numbers: readonly PhoneNumberOption[];
  inboundPhoneNumberId: string | null;
  onInboundNumberChange: (next: string | null) => void;
  /** Registry ids of the providers this workspace has a credential for. */
  connectedProviders: ReadonlySet<string>;
  errorFor: (path: string) => string | undefined;
  isEdited: boolean;
};

export function PhoneCard({
  agentId,
  telephonyProvider,
  updateConfig,
  numbers,
  inboundPhoneNumberId,
  onInboundNumberChange,
  connectedProviders,
  errorFor,
  isEdited,
}: PhoneCardProps) {
  const provider = findProvider("telephony", telephonyProvider);
  const audio = audioProfileFor(telephonyProvider);
  const supportsDtmf = provider !== undefined && "dtmf" in provider && provider.dtmf;
  const supportsTransfer =
    provider !== undefined && "callTransfer" in provider && provider.callTransfer;
  // A carrier that takes no credentials, such as the browser "carrier", has nothing to
  // connect, and "Not connected" beside it would be a false alarm.
  const needsKey = provider === undefined || provider.credentials.length > 0;
  const isConnected = connectedProviders.has(telephonyProvider);

  return (
    <SectionCard
      id="phone"
      title={EDITOR_CARD_LABELS.phone}
      description="Which carrier places and answers calls, and which number rings this agent."
      aside={
        isEdited ? (
          <Badge size="sm" tone="warning">
            Edited
          </Badge>
        ) : undefined
      }
    >
      <Stack gap="md">
        <Row gap="lg" align="start" stackOnMobile>
          <Field
            {...guided(TELEPHONY_GUIDANCE.provider)}
            required
            error={errorFor("config.telephonyProvider")}
            className="flex-1"
          >
            {(control) => (
              <Select
                {...control}
                value={telephonyProvider}
                onChange={(event) =>
                  updateConfig((current) => ({ ...current, telephonyProvider: event.target.value }))
                }
              >
                {/* Runnable carriers, plus the stored one when it is not. */}
                {telephonyProviders
                  .filter((entry) => entry.runnable || entry.id === telephonyProvider)
                  .map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.runnable ? entry.name : `${entry.name} (coming soon)`}
                    </option>
                  ))}
              </Select>
            )}
          </Field>

          <Field label="Number it answers" className="flex-1">
            {(control) => (
              <Select
                {...control}
                value={inboundPhoneNumberId ?? ""}
                placeholder={numbers.length === 0 ? "No numbers in this workspace" : "Not bound"}
                disabled={numbers.length === 0}
                onChange={(event) => {
                  const next = event.target.value;
                  onInboundNumberChange(next === "" ? null : next);
                }}
              >
                {numbers.map((number) => {
                  // A number held by another agent is still offered, labelled: moving one
                  // is a normal thing to do, and hiding it would look like it had vanished.
                  const isHeldByOther =
                    number.inboundAgentId !== null && number.inboundAgentId !== agentId;
                  return (
                    <option key={number.id} value={number.id}>
                      {number.e164}
                      {number.label === null ? "" : `, ${number.label}`}
                      {isHeldByOther ? " (in use by another agent)" : ""}
                    </option>
                  );
                })}
              </Select>
            )}
          </Field>
        </Row>

        {!needsKey ? null : isConnected ? (
          <Status tone="success" size="sm">
            {provider?.name ?? telephonyProvider} is connected
          </Status>
        ) : (
          <Row gap="sm" align="center">
            <Status tone="warning" size="sm">
              {provider?.name ?? telephonyProvider} is not connected
            </Status>
            <TextLink as={Link} href="/connections" tone="accent" variant="inline">
              Connect
            </TextLink>
          </Row>
        )}

        {/*
          Derived, not chosen. Shown because the engine branches on these values rather than
          on the provider's name, so an encoding surprise here is the first thing to check
          when a call connects and the transcript is nonsense.
        */}
        <Row gap="sm" align="center" wrap>
          <Text as="span" size="xs" tone="muted">
            This carrier fixes
          </Text>
          <Badge tone="neutral">{audio.encoding}</Badge>
          <Badge tone="neutral">{audio.sampleRate / 1000} kHz</Badge>
          {supportsDtmf ? (
            <Badge tone="success">Keypad input</Badge>
          ) : (
            <Badge tone="neutral">No keypad</Badge>
          )}
          {supportsTransfer ? (
            <Badge tone="success">Call transfer</Badge>
          ) : (
            <Badge tone="neutral">No transfer</Badge>
          )}
        </Row>
        {telephonyProvider === "web" ? (
          <HelpText>
            A browser call has no phone leg, so nobody can reach it by dialling a number.
          </HelpText>
        ) : null}

        <HelpText>
          The number is linked as soon as you choose it, without Save changes. One number rings one
          agent, so choosing it here takes it from any agent that had it.
        </HelpText>
      </Stack>
    </SectionCard>
  );
}
