import { Card, Checkbox, Text } from "@voxai/ui";

/**
 * One thing that can be brought over into a new workspace, in its own bordered row: a
 * checkbox, how many there are, and a line naming them.
 *
 * Provider connections are always ticked and cannot be unticked, so their row is disabled
 * rather than absent: the user should see that they are coming.
 */

/** How many of one kind of thing there is to copy, and the first few names, for the labels. */
export type CopyGroup = {
  count: number;
  names: readonly string[];
};

export type CopyChoiceProps = {
  label: string;
  group: CopyGroup;
  checked: boolean;
  disabled: boolean;
  /** What comes over and what to expect of it. */
  description: string;
  onChange?: (checked: boolean) => void;
};

export function CopyChoice({
  label,
  group,
  checked,
  disabled,
  description,
  onChange,
}: CopyChoiceProps) {
  return (
    <Card padding="sm">
      <Checkbox
        rowClassName="w-full"
        label={
          <>
            {label}{" "}
            <Text as="span" mono size="xs" tone="subtle">
              {group.count}
            </Text>
          </>
        }
        description={description}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange?.(event.target.checked)}
      />
    </Card>
  );
}
