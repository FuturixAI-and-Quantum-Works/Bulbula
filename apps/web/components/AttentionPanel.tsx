import Link from "next/link";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Card, Divider, Heading, Icon, Row, Stack, Status, Text, TextLink } from "@voxai/ui";
import type { AttentionItem } from "../lib/overview-metrics";
import { PhoneNumber } from "./PhoneNumber";

/**
 * What broke, and where to fix it.
 *
 * Each entry names the thing, says why in the provider's or the call's own words, and
 * ends in one link to the page where the fix is made. A list of problems with no way
 * to act on them is the dashboard equivalent of an alarm with no off switch.
 *
 * Laid out as columns so three problems read as three, side by side, each with its own
 * action under it, and a fourth wraps to a second row instead of lengthening one.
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
      <Row gap="sm" align="baseline" className="p-5">
        <Heading level={2} size="lg" id="overview-attention">
          Needs attention
        </Heading>
        {items.length === 0 ? null : (
          <Text size="sm" tone="subtle" tabular>
            {items.length}
          </Text>
        )}
      </Row>

      {items.length === 0 ? (
        <Row gap="sm" align="center" className="px-5 pb-5">
          <Status tone="success">All clear</Status>
          <Text size="sm" tone="muted">
            No failed calls, broken connections or unrouted numbers.
          </Text>
        </Row>
      ) : (
        <>
          <Divider subtle />
          <Row
            gap="none"
            align="stretch"
            className="grid grid-cols-1 list-none m-0 p-0 md:grid-cols-3"
            as="ul"
          >
            {items.map((item) => (
              <Stack
                as="li"
                key={item.id}
                gap="sm"
                align="start"
                className="list-none border-t border-t-border-subtle p-5 first:border-t-0 md:border-t-0 md:border-s md:border-s-border-subtle md:nth-[3n+1]:border-s-0 md:nth-[n+4]:border-t md:nth-[n+4]:border-t-border-subtle"
              >
                <Status tone={item.tone === "danger" ? "danger" : "warning"} size="sm">
                  {KIND_LABEL[item.kind]}
                </Status>
                {item.kind === "number" ? (
                  <PhoneNumber value={item.title} />
                ) : (
                  <Text size="sm" weight="medium">
                    {item.title}
                  </Text>
                )}
                <Text size="sm" tone="muted" clamp={3}>
                  {item.detail}
                </Text>
                <TextLink as={Link} href={item.href} tone="accent" variant="quiet">
                  <Row as="span" gap="xs" align="center">
                    <Text as="span" size="sm" tone="inherit">
                      {item.actionLabel}
                    </Text>
                    <Icon icon={ArrowRight01Icon} size="sm" />
                  </Row>
                </TextLink>
              </Stack>
            ))}
          </Row>
        </>
      )}
    </Card>
  );
}
