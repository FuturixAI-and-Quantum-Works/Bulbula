import { ProgressBar, Stack, Status, Text, type ProgressTone } from "@voxai/ui";
import type { ParsedContactList } from "@voxai/core";
import { formatCount } from "../lib/format";

/**
 * How an uploaded file divided: ready, duplicate, rejected.
 *
 * The three numbers add up to every non-blank row, which is what lets someone trust
 * that nothing went missing. They are written out under the bar as people, each with
 * what it means for the call, and the bar only shows the proportion.
 */

export type ContactSplitProps = {
  parsed: ParsedContactList;
};

type Line = {
  readonly key: "ready" | "duplicates" | "rejected";
  readonly value: number;
  readonly title: string;
  readonly detail: string;
  // A tone both the bar and the status dot know, so one value colours both.
  readonly tone: Extract<ProgressTone, "success" | "warning" | "danger">;
};

export function ContactSplit({ parsed }: ContactSplitProps) {
  const lines: readonly Line[] = [
    {
      key: "ready",
      value: parsed.contacts.length,
      title: "Ready to call",
      detail: "Accepted, in the order of the file",
      tone: "success",
    },
    {
      key: "duplicates",
      value: parsed.duplicates.length,
      title: "Duplicates",
      detail: "Repeats of an earlier row, called once",
      tone: "warning",
    },
    {
      key: "rejected",
      value: parsed.rejected.length,
      title: "Rejected",
      detail: "Not called until the file is fixed",
      tone: "danger",
    },
  ];
  const total = lines.reduce((sum, line) => sum + line.value, 0);

  return (
    <Stack gap="md">
      <ProgressBar
        segments={lines.map((line) => ({
          value: line.value,
          label: line.title.toLowerCase(),
          tone: line.tone,
        }))}
        total={total}
        label="How the file split"
        size="md"
      />
      <Stack as="ul" gap="sm" aria-label="How the file split" className="list-none m-0 p-0">
        {lines.map((line) => (
          <Stack as="li" key={line.key} gap="none">
            <Status tone={line.tone} size="sm">
              <Text as="span" size="sm" weight="semibold" mono tabular>
                {formatCount(line.value)}
              </Text>{" "}
              <Text as="span" size="sm" weight="medium">
                {line.title}
              </Text>
            </Status>
            <Text size="xs" tone="subtle">
              {line.detail}
            </Text>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}
