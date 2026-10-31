import { Button } from "./Button";
import { Row } from "./Row";
import { Text } from "./Text";
import { cn } from "./cn";

/**
 * A short row of mutually exclusive choices, all visible at once.
 *
 * For a handful of options where hiding them in a `<select>` costs a click per try:
 * a date preset, a view. It is a group of toggle buttons rather than a radio group,
 * because each option applies the moment it is pressed and a press on the selected
 * one is a no-op, so there is no form state to submit. `aria-pressed` carries the
 * selection to a screen reader, and the selected segment also differs in fill and
 * in a lifted shadow, so the state is never colour alone.
 *
 * Built from `Button` so the focus ring, the hit area and the control height match
 * the inputs beside it. The sunken pill is the track and the selected segment sits
 * on it as a raised pill.
 */

export type SegmentedOption<Value extends string> = {
  value: Value;
  label: string;
  /** How many things the option would show, in small figures after the label. */
  count?: number;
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
    <Row
      role="group"
      aria-label={label}
      gap="xs"
      wrap={false}
      className={cn(
        "shrink-0 w-fit p-1 rounded-pill border border-border-default bg-background-sunken",
        className,
      )}
    >
      {options.map((option) => {
        const isSelected = option.value === value;
        return (
          <Button
            key={option.value}
            size="sm"
            variant="segment"
            aria-pressed={isSelected}
            onClick={() => {
              if (!isSelected) onChange(option.value);
            }}
          >
            {option.label}
            {option.count === undefined ? null : (
              <Text as="span" size="xs" tone="subtle" mono className="ms-2">
                {option.count}
              </Text>
            )}
          </Button>
        );
      })}
    </Row>
  );
}
