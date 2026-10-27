"use client";

import { useState } from "react";
import Link from "next/link";
import { Search01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Card,
  Disclosure,
  Divider,
  EmptyState,
  Heading,
  Icon,
  Input,
  Row,
  Stack,
  Text,
  TextLink,
} from "@voxai/ui";
import { ConnectionRow } from "./ConnectionRow";
import {
  LAYERS,
  STARTER_SET,
  isStarter,
  layerFor,
  matchesQuery,
  orderLayer,
  type ComingSoonItem,
  type ConnectionItem,
} from "../lib/connections";

/**
 * Every connection, grouped by layer, with a search box.
 *
 * ## What it decides
 *
 * An empty workspace gets the four-provider starter set on top, because the first
 * thing a self-hoster does is connect something and the full catalogue is a poor place
 * to start. Once anything is connected the starter set goes away and connected
 * providers lead each group instead. Searching hides the starter set too: a person who
 * typed a name wants that name, not a suggestion.
 *
 * Providers without an adapter sit in a collapsed list at the bottom. They are in the
 * catalogue so someone looking for one learns it is planned, but they are not choices,
 * so they take one line until asked for.
 */

/** Rows shown in a group before "Show all". Connected rows are never hidden. */
const COLLAPSED_ROWS = 6;

export type ConnectionsListProps = {
  items: readonly ConnectionItem[];
  comingSoon: readonly ComingSoonItem[];
  canEdit: boolean;
};

/** "Model, transcription, voice": what one key from this provider covers. */
function coverageOf(item: ConnectionItem): string {
  const words = [item.kind, ...item.alsoCovers].map((kind) => layerFor(kind).short.toLowerCase());
  const sentence = words.join(", ");
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export function ConnectionsList({ items, comingSoon, canEdit }: ConnectionsListProps) {
  const [query, setQuery] = useState("");
  const [expandedKinds, setExpandedKinds] = useState<readonly string[]>([]);
  const [isComingSoonOpen, setIsComingSoonOpen] = useState(false);

  const isSearching = query.trim() !== "";
  const hasAnyConnection = items.some((item) => item.isConnected);
  const showStarter = !hasAnyConnection && !isSearching;

  const starterItems = STARTER_SET.flatMap((entry) => {
    const found = items.find((item) => item.kind === entry.kind && item.id === entry.id);
    return found === undefined ? [] : [found];
  });

  const matchingComingSoon = comingSoon.filter((item) => matchesQuery(item, query));
  // Groups are built from what matches, so an empty one drops out of a search entirely.
  const groups = LAYERS.map((layer) => {
    const inLayer = items.filter((item) => item.kind === layer.kind);
    const visible = inLayer
      .filter((item) => !(showStarter && isStarter(item)))
      .filter((item) => matchesQuery(item, query));
    return { layer, total: inLayer, rows: orderLayer(visible) };
  }).filter((group) => group.rows.length > 0);

  const hasNothing = isSearching && groups.length === 0 && matchingComingSoon.length === 0;

  return (
    <Stack gap="xl">
      <Input
        type="search"
        aria-label="Search connections"
        placeholder="Search providers or layers, such as deepgram or voice"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        startAdornment={<Icon icon={Search01Icon} size="sm" />}
        wrapperClassName="max-w-(--container-form)"
      />

      {showStarter ? (
        <Stack gap="md" as="section" aria-labelledby="connections-starter">
          <Stack gap="xs">
            <Heading level={2} size="sm" id="connections-starter">
              Start with these four
            </Heading>
            <Text size="sm" tone="muted">
              A call needs a model, a transcriber, a voice and a carrier. OpenAI covers the first
              three, so OpenAI and Twilio is enough to place a call.
            </Text>
          </Stack>
          <Card padding="none">
            <Stack as="ul" gap="none" className="list-none m-0 p-0">
              {starterItems.map((item, index) => (
                <Stack as="li" key={`${item.kind}:${item.id}`} gap="none">
                  {index === 0 ? null : <Divider subtle />}
                  <ConnectionRow item={item} canEdit={canEdit} capability={coverageOf(item)} />
                </Stack>
              ))}
            </Stack>
          </Card>
        </Stack>
      ) : null}

      {groups.map(({ layer, total, rows }) => {
        const connectedInLayer = total.filter((item) => item.isConnected).length;
        const isExpanded = expandedKinds.includes(layer.kind);
        const connectedRows = rows.filter((item) => item.isConnected).length;
        const limit = Math.max(COLLAPSED_ROWS, connectedRows);
        const shouldCollapse = !isSearching && !isExpanded && rows.length > limit;
        const shown = shouldCollapse ? rows.slice(0, limit) : rows;

        return (
          <Stack key={layer.kind} gap="md" as="section" aria-labelledby={`layer-${layer.kind}`}>
            <Row gap="md" align="baseline" justify="between">
              <Stack gap="xs">
                <Row gap="sm" align="baseline">
                  <Heading level={2} size="sm" id={`layer-${layer.kind}`}>
                    {layer.title}
                  </Heading>
                  <Text as="span" size="xs" tone="subtle" tabular>
                    {connectedInLayer} of {total.length} connected
                  </Text>
                </Row>
                <Text size="xs" tone="muted">
                  {layer.description}
                </Text>
              </Stack>
            </Row>

            <Card padding="none">
              <Stack as="ul" gap="none" className="list-none m-0 p-0">
                {shown.map((item, index) => (
                  <Stack as="li" key={`${item.kind}:${item.id}`} gap="none">
                    {index === 0 ? null : <Divider subtle />}
                    <ConnectionRow item={item} canEdit={canEdit} />
                  </Stack>
                ))}
              </Stack>
              {shouldCollapse ? (
                <Stack gap="none">
                  <Divider subtle />
                  <Row justify="center" className="px-4 py-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setExpandedKinds((kinds) => [...kinds, layer.kind])}
                    >
                      Show all {rows.length}
                    </Button>
                  </Row>
                </Stack>
              ) : null}
            </Card>
          </Stack>
        );
      })}

      {!isSearching || "embeddings knowledge vectors".includes(query.trim().toLowerCase()) ? (
        <Stack gap="md" as="section" aria-labelledby="layer-embeddings">
          <Stack gap="xs">
            <Heading level={2} size="sm" id="layer-embeddings">
              Embeddings
            </Heading>
            <Text size="xs" tone="muted">
              Turns knowledge base text into vectors the agent can search.
            </Text>
          </Stack>
          <Card variant="sunken" padding="md">
            <Text size="sm" tone="muted">
              Embeddings have no connection of their own. Each knowledge base points at an
              OpenAI-compatible endpoint, a model, and a model provider&apos;s key, in its own
              settings. A knowledge base using a key is counted on that provider's row.{" "}
              <TextLink as={Link} href="/knowledge" variant="inline" tone="accent">
                Open knowledge
              </TextLink>
            </Text>
          </Card>
        </Stack>
      ) : null}

      {matchingComingSoon.length > 0 ? (
        <Disclosure
          label="Coming soon"
          meta={`${matchingComingSoon.length} providers without an adapter`}
          open={isSearching ? true : isComingSoonOpen}
          onOpenChange={setIsComingSoonOpen}
        >
          <Stack gap="md">
            <Text size="xs" tone="muted">
              Bulbula cannot run calls on these yet, so they cannot be connected or chosen for an
              agent.
            </Text>
            {LAYERS.map((layer) => {
              const inLayer = matchingComingSoon.filter((item) => item.kind === layer.kind);
              if (inLayer.length === 0) return null;
              return (
                <Stack key={layer.kind} gap="xs">
                  <Text size="xs" tone="subtle" weight="medium">
                    {layer.title}
                  </Text>
                  <Row gap="sm" align="center">
                    {inLayer.map((item) => (
                      <Badge key={`${item.kind}:${item.id}`} tone="neutral" size="sm">
                        {item.name}
                      </Badge>
                    ))}
                  </Row>
                </Stack>
              );
            })}
          </Stack>
        </Disclosure>
      ) : null}

      {hasNothing ? (
        <EmptyState
          compact
          title="No provider matches that search"
          description="Try the provider's name, or a layer such as voice, speech-to-text or telephony."
          action={
            <Button variant="secondary" onClick={() => setQuery("")}>
              Clear search
            </Button>
          }
        />
      ) : null}
    </Stack>
  );
}
