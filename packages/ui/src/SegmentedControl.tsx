import { Box } from "./Box";
import { Button } from "./Button";
import { Row } from "./Row";
import { cn } from "./cn";

/**
 * A short row of mutually exclusive choices, all visible at once.
 *
 * For a handful of options where hiding them in a `<select>` costs a click per try:
 * a date preset, a view. It is a group of toggle buttons rather than a radio group,
 * because each option applies the moment it is pressed and a press on the selected
 * one is a no-op, so there is no form state to submit. `aria-pressed` carries the
 * selection to a screen reader, and the selected option also differs in fill, so the
 * state is never colour alone.
 *
 * Built from `Button` so the focus ring, the hit area and the control height match
 * the inputs beside it.
 */

export type SegmentedOption<Value extends string> = {
  value: Value;
  label: string;
};

export type SegmentedControlProps<Value extends string> = {
  /** Names the group for assistive technology. Required: the options alone do not say what they choose. */
  label: string;
  options: readonly SegmentedOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SegmentedControl<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<Value>) {
  return (
    <Box role="group" aria-label={label} className={cn("shrink-0", className)}>
      <Row gap="xs" wrap={false}>
        {options.map((option) => {
          const isSelected = option.value === value;
          return (
            <Button
              key={option.value}
              size="sm"
              variant={isSelected ? "secondary" : "ghost"}
              aria-pressed={isSelected}
              onClick={() => {
                if (!isSelected) onChange(option.value);
              }}
            >
              {option.label}
            </Button>
          );
        })}
      </Row>
    </Box>
  );
}
