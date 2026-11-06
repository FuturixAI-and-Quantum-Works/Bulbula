"use client";

import { HelpText, Slider, Stack, Switch } from "@voxai/ui";
import type { GuidedFieldProps } from "../../lib/agent-guidance";
import type { SliderScale } from "./SliderSetting";

/**
 * A number setting that is unset until someone chooses to set it: a switch, and the
 * slider only while it is on.
 *
 * Unset means "the provider's own value", which a slider cannot say, since it always holds
 * a number. The switch is the label's row, so there is no second label for the same
 * control, and the slider is named for the setting it belongs to.
 */

export type OptionalSliderProps = {
  guidance: GuidedFieldProps;
  error: string | undefined;
  enabled: boolean;
  /** Called with the switch's new state. The caller decides what switching on fills in. */
  onToggle: (enabled: boolean) => void;
  value: number;
  onChange: (next: number) => void;
  scale: SliderScale;
};

export function OptionalSlider({
  guidance,
  error,
  enabled,
  onToggle,
  value,
  onChange,
  scale,
}: OptionalSliderProps) {
  return (
    <Stack gap="xs">
      <Switch
        {...guidance}
        labelFirst
        checked={enabled}
        invalid={error !== undefined}
        onChange={(event) => onToggle(event.target.checked)}
      />
      {enabled ? (
        <Slider
          {...scale}
          aria-label={guidance.label}
          inputLabel={guidance.label}
          invalid={error !== undefined}
          value={value}
          onChange={onChange}
        />
      ) : null}
      {error === undefined ? null : (
        <HelpText tone="error" role="alert">
          {error}
        </HelpText>
      )}
    </Stack>
  );
}
