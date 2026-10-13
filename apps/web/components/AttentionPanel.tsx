import Link from "next/link";
import { ButtonLink, Card, Divider, Heading, Row, Stack, Status, Text } from "@voxai/ui";
import type { AttentionItem } from "../lib/overview-metrics";

/**
 * What broke, and where to fix it.
 *
 * Each entry names the thing, says why in the provider's or the call's own words, and
 * ends in one link to the page where the fix is made. A list of problems with no way
 * to act on them is the dashboard equivalent of an alarm with no off switch.
 *
 * Quiet when nothing is wrong: one line and a tick, not an empty state. A green
 * all-clear takes the room of a problem, and someone checking in each morning wants
 * to see the page give that room back.
 */

export type AttentionPanelProps = {
  items: readonly AttentionItem[];
};

const KIND_LABEL = {
  provider: "Connection",
  failed_calls: "Failed calls",
  number: "Number",
} as const satisfies Record<AttentionItem["kind"], string>;

export function AttentionPanel({ items }: AttentionPanelProps) {
  return (
    <Card padding="none" as="section" aria-labelledby="overview-attention">
      <Row gap="sm" align="baseline" className="p-4 pb-3">
        <Heading level={2} size="sm" id="overview-attention">
          Needs attention
        </Heading>
        {items.length === 0 ? null : (
          <Text size="xs" tone="subtle" tabular>
            {items.length}
          </Text>
        )}
      </Row>

      {items.length === 0 ? (
        <Row gap="sm" align="center" className="px-4 pb-4">
          <Status tone="success">All clear</Status>
          <Text size="sm" tone="muted">
            No failed calls, broken connections or unrouted numbers.
          </Text>
        </Row>
      ) : (
        <Stack as="ul" gap="none" className="list-none m-0 p-0">
          {items.map((item) => (
            <Stack as="li" key={item.id} gap="none">
              <Divider subtle />
              <Row gap="md" justify="between" align="center" className="px-4 py-3">
                <Stack gap="xs" className="min-w-0 flex-1">
                  <Row gap="sm" align="center">
                    <Status tone={item.tone === "danger" ? "danger" : "warning"} size="sm">
                      {KIND_LABEL[item.kind]}
                    </Status>
                  </Row>
                  <Text size="sm" weight="medium">
                    {item.title}
                  </Text>
                  <Text size="xs" tone="muted" clamp={2}>
                    {item.detail}
                  </Text>
                </Stack>
                <ButtonLink as={Link} href={item.href} variant="secondary" size="sm">
                  {item.actionLabel}
                </ButtonLink>
              </Row>
            </Stack>
          ))}
        </Stack>
      )}
    </Card>
  );
}
