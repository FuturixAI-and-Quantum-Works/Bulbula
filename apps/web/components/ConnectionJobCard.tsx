"use client";

import { useState } from "react";
import { Alert02Icon } from "@hugeicons/core-free-icons";
import { Badge, Button, Callout, Card, Divider, Heading, Icon, Row, Stack, Text } from "@voxai/ui";
import type { ProviderKind } from "@voxai/core";
import { layerFor, type ConnectionItem } from "../lib/connections";
import { ConnectionLayerIcon } from "./ConnectionLayerIcon";
import { ConnectionRow } from "./ConnectionRow";

/**
 * One job's card: what the job is, how many providers are connected, and a row for each
 * provider that can do it.
 *
 * A job a call needs and has no provider for is the one card in the set that asks for
 * action, so it wears the attention border, says "Needs a provider" where the others
 * count, and opens with the reason: what is blocked and which providers agents already
 * name.
 */

/** Rows shown before "Show all". Connected rows are never hidden. */
const COLLAPSED_ROWS = 4;

export type ConnectionJobCardProps = {
  kind: ProviderKind;
  /** Every provider in this job, for the "1 of 14 connected" count. */
  total: readonly ConnectionItem[];
  /** The rows to show, already ordered and filtered by the page's search. */
  rows: readonly ConnectionItem[];
  canEdit: boolean;
  /** A search is active, so every match is shown rather than the first few. */
  isSearching: boolean;
  /** Set when the job is one a call needs and nothing is connected for it. */
  notice: { readonly title: string; readonly body: string } | null;
};

export function ConnectionJobCard({
  kind,
  total,
  rows,
  canEdit,
  isSearching,
  notice,
}: ConnectionJobCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const layer = layerFor(kind);

  const connectedCount = total.filter((item) => item.isConnected).length;
  const connectedRows = rows.filter((item) => item.isConnected).length;
  const limit = Math.max(COLLAPSED_ROWS, connectedRows);
  const shouldCollapse = !isSearching && !isExpanded && rows.length > limit;
  const shown = shouldCollapse ? rows.slice(0, limit) : rows;

  return (
    <Card
      as="section"
      id={`job-${kind}`}
      aria-labelledby={`layer-${kind}`}
      padding="none"
      tone={notice === null ? "default" : "attention"}
    >
      <Stack gap="none">
        <Row gap="md" align="start" wrap={false} className="p-4">
          <ConnectionLayerIcon kind={kind} tone={notice === null ? "neutral" : "warning"} />
          <Stack gap="none" className="min-w-0 grow">
            <Heading level={3} size="sm" id={`layer-${kind}`}>
              {layer.jobTitle}
            </Heading>
            <Text size="xs" tone="subtle">
              {layer.description}
            </Text>
          </Stack>
          {notice === null ? (
            <Text size="xs" tone="subtle" tabular className="whitespace-nowrap">
              {connectedCount} of {total.length} connected
            </Text>
          ) : (
            <Badge tone="warning" className="whitespace-nowrap">
              Needs a provider
            </Badge>
          )}
        </Row>

        {notice === null ? null : (
          <Stack gap="none" className="px-4 pb-4">
            <Callout tone="warning" icon={<Icon icon={Alert02Icon} />} title={notice.title}>
              {notice.body}
            </Callout>
          </Stack>
        )}

        <Stack as="ul" gap="none" className="list-none m-0 p-0">
          {shown.map((item) => (
            <Stack as="li" key={`${item.kind}:${item.id}`} gap="none">
              <Divider subtle />
              <ConnectionRow item={item} canEdit={canEdit} />
            </Stack>
          ))}
        </Stack>

        {shouldCollapse ? (
          <Stack gap="none">
            <Divider subtle />
            <Row justify="center" className="px-4 py-2">
              <Button size="sm" variant="ghost" onClick={() => setIsExpanded(true)}>
                Show all {rows.length}
              </Button>
            </Row>
          </Stack>
        ) : null}
      </Stack>
    </Card>
  );
}
