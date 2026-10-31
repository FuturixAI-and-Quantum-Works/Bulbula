"use client";

import type { TransferConfig } from "@voxai/core";
import {
  Field,
  HelpText,
  Input,
  SegmentedControl,
  Stack,
  Switch,
  type SegmentedOption,
} from "@voxai/ui";

/**
 * Whether the agent may hand a caller to a person, and to whom.
 *
 * Turning it on is what offers the model its `transfer_call` tool; the number comes from
 * here, never from the model, so a caller cannot talk the agent into dialling anywhere.
 * The colleague is not announced before the bridge on any carrier yet, so there is no
 * field for a message to them.
 */

export type TransferFieldsProps = {
  value: TransferConfig | undefined;
  onChange: (next: TransferConfig | undefined) => void;
  /** Whether the agent's carrier can transfer a live call at all. */
  carrierSupportsTransfer: boolean;
  carrierName: string;
  errorFor: (field: "destination" | "callerMessage") => string | undefined;
  /**
   * Leaves out the on/off switch, for a caller that draws its own, such as a row in the
   * setup flow. The fields still show only while `value` is set.
   */
  switchHidden?: boolean;
};

const MODE_OPTIONS = [
  { value: "warm", label: "Ring until answered" },
  { value: "cold", label: "Hand over at once" },
] as const satisfies readonly SegmentedOption<TransferConfig["mode"]>[];

/** What switching transfer on starts from: ring until answered, no number yet. */
export const DEFAULT_TRANSFER: TransferConfig = {
  mode: "warm",
  destination: "",
  callerMessage: "",
};

export function TransferFields({
  value,
  onChange,
  carrierSupportsTransfer,
  carrierName,
  errorFor,
  switchHidden = false,
}: TransferFieldsProps) {
  const isOn = value !== undefined;

  return (
    <Stack gap="md">
      {switchHidden ? null : (
        <Switch
          label="Let the agent transfer calls to a person"
          hint="When the caller asks for a human, or the agent cannot help, it hands them to this number."
          labelFirst
          checked={isOn}
          onChange={(event) => onChange(event.target.checked ? DEFAULT_TRANSFER : undefined)}
        />
      )}

      {isOn && !carrierSupportsTransfer ? (
        <HelpText tone="error">
          {carrierName} cannot transfer a live call, so the agent will say it could not connect the
          caller. Choose another carrier on the Telephony tab.
        </HelpText>
      ) : null}

      {value === undefined ? null : (
        <>
          <Field
            label="Transfer to"
            hint="A phone number with its country code."
            required
            error={errorFor("destination")}
          >
            {(control) => (
              <Input
                {...control}
                type="tel"
                inputMode="tel"
                placeholder="+919876543210"
                value={value.destination}
                onChange={(event) => onChange({ ...value, destination: event.target.value.trim() })}
              />
            )}
          </Field>

          <Field
            label="What the agent says first"
            hint="Spoken to the caller just before the transfer starts."
            error={errorFor("callerMessage")}
          >
            {(control) => (
              <Input
                {...control}
                maxLength={500}
                placeholder="Connecting you to our team now, please stay on the line."
                value={value.callerMessage ?? ""}
                onChange={(event) => onChange({ ...value, callerMessage: event.target.value })}
              />
            )}
          </Field>

          <Field
            label="While it connects"
            hint={
              value.mode === "warm"
                ? "The caller hears ringing until your colleague picks up."
                : "The line is handed over straight away, before anyone answers, so a missed transfer can leave the caller in silence."
            }
          >
            {() => (
              <SegmentedControl
                label="While it connects"
                options={MODE_OPTIONS}
                value={value.mode}
                onChange={(mode) => onChange({ ...value, mode })}
              />
            )}
          </Field>
        </>
      )}
    </Stack>
  );
}
