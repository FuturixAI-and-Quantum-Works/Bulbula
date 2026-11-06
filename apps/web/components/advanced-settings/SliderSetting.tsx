"use client";

import { Field, Slider, Stack, type SliderProps } from "@voxai/ui";
import type { GuidedFieldProps } from "../../lib/agent-guidance";

/**
 * A number setting: a labelled slider with its number box, the hint under it, the
 * refusal if the save refused it, and room for a warning when the value leaves the range
 * that works.
 *
 * Most of the sheet is this one shape, so it is written once. The warning is a slot rather
 * than a prop with a threshold, because each setting's notion of "too far" is its own.
 */

export type SliderScale = Pick<SliderProps, "min" | "max" | "step" | "unit" | "formatValue">;

export type SliderSettingProps = {
  guidance: GuidedFieldProps;
  error: string | undefined;
  value: number;
  onChange: (next: number) => void;
  scale: SliderScale;
  disabled?: boolean;
  /** Shown under the slider, usually a `HelpText` saying why this value is a poor one. */
  warning?: React.ReactNode;
};

export function SliderSetting({
  guidance,
  error,
  value,
  onChange,
  scale,
  disabled = false,
  warning,
}: SliderSettingProps) {
  return (
    <Field {...guidance} error={error}>
      {(control) => (
        <Stack gap="xs">
          <Slider
            {...control}
            {...scale}
            inputLabel={guidance.label}
            value={value}
            disabled={disabled}
            onChange={onChange}
          />
          {warning}
        </Stack>
      )}
    </Field>
  );
}
