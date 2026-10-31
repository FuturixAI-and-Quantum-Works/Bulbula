"use client";

import { useState } from "react";
import Link from "next/link";
import { HashtagIcon, LockIcon, Search01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Callout,
  Card,
  Disclosure,
  Divider,
  EmptyState,
  Grid,
  Heading,
  Icon,
  Input,
  PageBody,
  PageHeader,
  Row,
  Stack,
  Text,
  TextLink,
} from "@voxai/ui";
import { ConnectionJobCard } from "./ConnectionJobCard";
import { ConnectionNeeds } from "./ConnectionNeeds";
import { ConnectionRow } from "./ConnectionRow";
import {
  LAYERS,
  STARTER_SET,
  isStarter,
  layerFor,
  matchesQuery,
  missingLayerNotice,
  orderLayer,
  type ComingSoonItem,
  type ConnectionItem,
} from "../lib/connections";

/**
 * The Connections page below its title: what a call needs, a card for each job, the
 * optional jobs, and a search box that filters the cards.
 *
 * ## What it decides
 *
 * An empty workspace gets the four-provider starter set on top, because the first
 * thing a self-hoster does is connect something and the full catalogue is a poor place
 * to start. Once anything is connected the starter set goes away and connected
 * providers lead each card instead. Searching hides the starter set and the tiles too: a
 * person who typed a name wants that name, not a suggestion.
 *
 * Providers without an adapter sit in a collapsed list at the bottom. They are in the
 * catalogue so someone looking for one learns it is planned, but they are not choices,
 * so they take one line until asked for.
 *
 * The title is rendered here rather than by the route because the search box sits in it,
 * and the box's text lives in this component.
 */

export type ConnectionsListProps = {
  items: readonly ConnectionItem[];
  comingSoon: readonly ComingSoonItem[];
  canEdit: boolean;
  /** What happened to the last sign-in, shown between the title and the page. */
  banner?: React.ReactNode;
};

/** "Model, transcription, voice": what one key from this provider covers. */
function coverageOf(item: ConnectionItem): string {
  const words = [item.kind, ...item.alsoCovers].map((kind) => layerFor(kind).short.toLowerCase());
  const sentence = words.join(", ");
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export function ConnectionsList({ items, comingSoon, canEdit, banner }: ConnectionsListProps) {
  const [query, setQuery] = useState("");
  const [isComingSoonOpen, setIsComingSoonOpen] = useState(false);

  const isSearching = query.trim() !== "";
  const hasAnyConnection = items.some((item) => item.isConnected);
  const showStarter = !hasAnyConnection && !isSearching;

  const starterItems = STARTER_SET.flatMap((entry) => {
    const found = items.find((item) => item.kind === entry.kind && item.id === entry.id);
    return found === undefined ? [] : [found];
  });

  const matchingComingSoon = comingSoon.filter((item) => matchesQuery(item, query));
  // Cards are built from what matches, so an empty one drops out of a search entirely.
  const groups = LAYERS.map((layer) => {
    const inLayer = items.filter((item) => item.kind === layer.kind);
    const visible = inLayer
      .filter((item) => !(showStarter && isStarter(item)))
      .filter((item) => matchesQuery(item, query));
    return { layer, total: inLayer, rows: orderLayer(visible) };
  }).filter((group) => group.rows.length > 0);

  const requiredGroups = groups.filter((group) => group.layer.isRequired);
  const optionalGroups = groups.filter((group) => !group.layer.isRequired);

  const hasNothing = isSearching && groups.length === 0 && matchingComingSoon.length === 0;

  const card = ({ layer, total, rows }: (typeof groups)[number]) => (
    <ConnectionJobCard
      key={layer.kind}
      kind={layer.kind}
      total={total}
      rows={rows}
      canEdit={canEdit}
      isSearching={isSearching}
      notice={missingLayerNotice(layer.kind, items)}
    />
  );

  return (
    <PageBody>
      <PageHeader
        title="Connections"
        description="The services your agents run on. Connect each once and every agent can use it."
        actions={
          <Input
            type="search"
            aria-label="Search connections"
            placeholder="Search providers or jobs"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            startAdornment={<Icon icon={Search01Icon} size="sm" />}
            wrapperClassName="w-72"
          />
        }
      />

      {banner}

      {isSearching ? null : (
        <Stack as="section" gap="xl" aria-labelledby="connections-needs">
          <ConnectionNeeds items={items} />
        </Stack>
      )}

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

      {requiredGroups.length > 0 ? (
        <Grid columns="xl" gap="xl" align="start">
          {requiredGroups.map(card)}
        </Grid>
      ) : null}

      {optionalGroups.length > 0 ? (
        <Stack as="section" gap="lg" aria-labelledby="connections-optional">
          <Stack gap="xs">
            <Heading level={2} size="lg" id="connections-optional">
              Optional
            </Heading>
            <Text size="sm" tone="muted">
              Calls work without these. Connect one when an agent needs it.
            </Text>
          </Stack>
          <Grid columns="lg" gap="xl" align="start">
            {optionalGroups.map(card)}
          </Grid>
        </Stack>
      ) : null}

      {!isSearching || "embeddings knowledge vectors".includes(query.trim().toLowerCase()) ? (
        <Callout
          title="Embeddings have no connection of their own"
          icon={<Icon icon={HashtagIcon} />}
        >
          Each knowledge base points at an OpenAI-compatible endpoint, a model and a provider&apos;s
          key in its own settings. A base using a key is counted on that provider&apos;s row.{" "}
          <TextLink as={Link} href="/knowledge" variant="inline" tone="accent">
            Open the knowledge base
          </TextLink>
        </Callout>
      ) : null}

      {matchingComingSoon.length > 0 ? (
        <Card padding="md">
          <Disclosure
            label="Coming soon"
            meta={`${matchingComingSoon.length} providers without an adapter`}
            open={isSearching ? true : isComingSoonOpen}
            onOpenChange={setIsComingSoonOpen}
          >
            <Stack gap="md">
              <Text size="sm" tone="muted">
                Bulbula can&apos;t run calls on these yet, so they can&apos;t be connected or chosen
                for an agent.
              </Text>
              {LAYERS.map((layer) => {
                const inLayer = matchingComingSoon.filter((item) => item.kind === layer.kind);
                if (inLayer.length === 0) return null;
                return (
                  <Stack key={layer.kind} gap="xs">
                    <Text size="xs" tone="subtle">
                      {layer.jobTitle}
                    </Text>
                    <Row gap="sm" align="center">
                      {inLayer.map((item) => (
                        <Badge key={`${item.kind}:${item.id}`} tone="neutral">
                          {item.name}
                        </Badge>
                      ))}
                    </Row>
                  </Stack>
                );
              })}
            </Stack>
          </Disclosure>
        </Card>
      ) : null}

      {hasNothing ? (
        <EmptyState
          compact
          title="No provider matches that search"
          description="Try the provider's name, or a job such as voice, speech to text or telephony."
          action={
            <Button variant="secondary" onClick={() => setQuery("")}>
              Clear search
            </Button>
          }
        />
      ) : null}

      <Row gap="sm" align="start" wrap={false}>
        <Icon icon={LockIcon} size="xs" className="text-subtle-foreground" />
        <Text size="xs" tone="subtle" className="max-w-(--container-prose)">
          {canEdit
            ? "Keys are encrypted with a master key held outside the database, and nobody can read one back, including you and us. A lost key is replaced rather than recovered. Connecting a provider makes it available to every agent in this workspace."
            : "Only an owner or admin can connect or change a provider."}
        </Text>
      </Row>
    </PageBody>
  );
}
