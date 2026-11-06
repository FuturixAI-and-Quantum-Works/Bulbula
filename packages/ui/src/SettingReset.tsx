import { RefreshIcon } from "@hugeicons/core-free-icons";
import { Button } from "./Button";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * The line under a setting that has been moved off its default: it says so, says what the
 * default is, and puts the setting back.
 *
 * Rendered only while the setting differs, and always under the control rather than beside
 * its label. A line that appeared above a slider would push the slider away from the
 * pointer in the middle of the drag that made it appear; below, only what follows moves.
 *
 * The word "Changed" carries the state with the dot, so it never rests on colour alone.
 * The button's name says which setting it resets and to what, since a list of these reads
 * as a column of identical "Reset" buttons to someone navigating by control.
 */

export type SettingResetProps = {
  /** What the setting is called, so the button names what it resets: "longest reply". */
  subject: string;
  /** The default as the control shows it, such as "250 tokens". */
  defaultText: string;
  onReset: () => void;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SettingReset({ subject, defaultText, onReset, className }: SettingResetProps) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", className)}>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-pill bg-warning" />
      <Text as="span" size="xs" weight="medium" tone="warning">
        Changed
      </Text>
      <Text as="span" size="xs" tone="subtle">
        The default is {defaultText}.
      </Text>
      <Button
        variant="ghost"
        size="xs"
        startIcon={<Icon icon={RefreshIcon} />}
        aria-label={`Reset ${subject} to ${defaultText}`}
        onClick={onReset}
      >
        Reset
      </Button>
    </div>
  );
}
