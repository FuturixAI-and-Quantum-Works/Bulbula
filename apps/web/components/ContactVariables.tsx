import { Row, Stack, Tag, Text } from "@voxai/ui";

/**
 * The columns of a contact file, as the `{names}` a goal or prompt can use.
 *
 * Shown with the rule for writing them: exactly as spelled, because a column called
 * `FirstName` and a prompt that says `{first_name}` is a call that opens with a literal
 * brace. A column called timezone does a second job, read as the person's zone for the
 * calling window, so that is said too.
 */

export type ContactVariablesProps = {
  columns: readonly string[];
};

export function ContactVariables({ columns }: ContactVariablesProps) {
  if (columns.length === 0) {
    return (
      <Text size="sm" tone="muted">
        No extra columns, so the prompt gets no variables from this list.
      </Text>
    );
  }

  return (
    <Stack gap="sm">
      <Row gap="sm" align="center">
        {columns.map((column) => (
          <Tag key={column} mono size="md">
            {`{${column}}`}
          </Tag>
        ))}
      </Row>
      <Text size="sm" tone="muted">
        Use these names in the agent&apos;s prompt exactly as written. A column called timezone is
        also read as the recipient&apos;s zone for the calling window.
      </Text>
    </Stack>
  );
}
