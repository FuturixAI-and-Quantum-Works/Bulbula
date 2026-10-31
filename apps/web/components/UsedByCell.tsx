import { Stack, Text } from "@voxai/ui";

/**
 * The agents that use a tool or an app, for a table cell: the first by name, then how many
 * more. With none it says so.
 */

/** An agent that uses something, as the table names it. */
export type UsedBy = { readonly id: string; readonly name: string };

export type UsedByCellProps = {
  agents: readonly UsedBy[];
};

export function UsedByCell({ agents }: UsedByCellProps) {
  const [first, ...rest] = agents;
  if (first === undefined) {
    return (
      <Text size="sm" tone="subtle">
        No agent yet
      </Text>
    );
  }
  return (
    <Stack gap="none" className="min-w-0">
      <Text size="sm" truncate>
        {first.name}
      </Text>
      {rest.length === 0 ? null : (
        <Text size="xs" tone="subtle">
          and {rest.length} more
        </Text>
      )}
    </Stack>
  );
}
