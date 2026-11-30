"use client";

import { useState } from "react";
import { LockIcon, Search01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Disclosure,
  EmptyState,
  Heading,
  Icon,
  Input,
  PageBody,
  PageHeader,
  Row,
  RowList,
  SegmentedControl,
  Stack,
  Text,
} from "@voxai/ui";
import { ConnectionCoverage } from "./ConnectionCoverage";
import { ConnectionDrawer } from "./ConnectionDrawer";
import { ProviderRow } from "./ProviderRow";
import {
  LAYERS,
  entryMatchesFilter,
  entryMatchesQuery,
  matchesQuery,
  orderEntries,
  providerEntries,
  type ComingSoonItem,
  type ConnectionFilter,
  type ConnectionItem,
  type ProviderEntry,
} from "../lib/connections";

/**
 * The Connections page below its title: one line on what a call needs, then one list of
 * providers, each once, with a drawer to connect or manage it.
 *
 * ## Why one list
 *
 * The page used to say the same thing three times: four job tiles, a starter list, then a
 * card per job listing providers, so OpenAI appeared in three cards and "needs a provider"
 * in two places. A provider is one key whatever it covers, so it is one row here, with its
 * jobs as tags. The filter narrows the list to a job when that is the question.
 *
 * ## Why a drawer
 *
 * The key form used to open inline and push every row under it down the page. In a
 * drawer the list stays put and the form gets room for the setup guide beside it.
 *
 * Providers without an adapter sit in a collapsed line at the bottom, so someone looking
 * for one learns it is planned without it competing with the real choices.
 */

export type ConnectionsListProps = {
  items: readonly ConnectionItem[];
  comingSoon: readonly ComingSoonItem[];
  canEdit: boolean;
};

/** Rows shown in the available list before "Show all". */
const COLLAPSED_ROWS = 6;

const FILTERS = [
  { value: "all", label: "All" },
  { value: "llm", label: "Model" },
  { value: "stt", label: "Listening" },
  { value: "tts", label: "Voice" },
  { value: "telephony", label: "Phone" },
  { value: "optional", label: "Optional" },
] as const satisfies readonly { value: ConnectionFilter; label: string }[];

export function ConnectionsList({ items, comingSoon, canEdit }: ConnectionsListProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ConnectionFilter>("all");
  const [isExpanded, setIsExpanded] = useState(false);
  const [isComingSoonOpen, setIsComingSoonOpen] = useState(false);
  // The id, not the entry, so the drawer shows the server's latest state after a save.
  const [openId, setOpenId] = useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const isSearching = query.trim() !== "";
  const entries = orderEntries(providerEntries(items));
  const visible = entries
    .filter((entry) => entryMatchesFilter(entry, filter))
    .filter((entry) => entryMatchesQuery(entry, query));
  const connected = visible.filter((entry) => entry.isConnected);
  const available = visible.filter((entry) => !entry.isConnected);
  const shouldCollapse = !isSearching && !isExpanded && available.length > COLLAPSED_ROWS;
  const shownAvailable = shouldCollapse ? available.slice(0, COLLAPSED_ROWS) : available;

  const matchingComingSoon = comingSoon.filter((item) => matchesQuery(item, query));
  const openEntry = entries.find((entry) => entry.id === openId) ?? null;

  function openDrawer(entry: ProviderEntry): void {
    setOpenId(entry.id);
    setIsDrawerOpen(true);
  }

  function showFilter(next: ConnectionFilter): void {
    setFilter(next);
    setIsExpanded(false);
  }

  const row = (entry: ProviderEntry) => (
    <ProviderRow key={entry.id} entry={entry} canEdit={canEdit} onOpen={openDrawer} />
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
            wrapperClassName="w-72 max-w-full"
          />
        }
      />

      {isSearching ? null : (
        <ConnectionCoverage
          items={items}
          onShowJob={(kind) => {
            showFilter(kind === "llm" || kind === "stt" || kind === "tts" ? kind : "telephony");
            document.getElementById("connections-list")?.scrollIntoView({ block: "start" });
          }}
        />
      )}

      <Stack gap="lg" id="connections-list">
        <SegmentedControl
          label="Show providers for"
          options={FILTERS}
          value={filter}
          onChange={showFilter}
          className="max-w-full overflow-x-auto"
        />

        {connected.length > 0 ? (
          <Stack as="section" gap="sm" aria-labelledby="connections-connected">
            <Heading level={2} size="sm" id="connections-connected">
              Connected
            </Heading>
            <RowList label="Connected providers">{connected.map(row)}</RowList>
          </Stack>
        ) : null}

        {available.length > 0 ? (
          <Stack as="section" gap="sm" aria-labelledby="connections-available">
            <Row gap="md" justify="between" align="center">
              <Heading level={2} size="sm" id="connections-available">
                {connected.length === 0 ? "Providers" : "Add another"}
              </Heading>
              <Text size="xs" tone="subtle" tabular>
                {available.length} available
              </Text>
            </Row>
            <RowList label="Providers you can connect">{shownAvailable.map(row)}</RowList>
            {shouldCollapse ? (
              <Row justify="center">
                <Button size="sm" variant="ghost" onClick={() => setIsExpanded(true)}>
                  Show all {available.length}
                </Button>
              </Row>
            ) : null}
          </Stack>
        ) : null}
      </Stack>

      {visible.length === 0 && isSearching ? (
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

      {matchingComingSoon.length > 0 ? (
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
      ) : null}

      <Row gap="sm" align="start" wrap={false}>
        <Icon icon={LockIcon} size="xs" className="text-subtle-foreground" />
        <Text size="xs" tone="subtle" className="max-w-(--container-prose)">
          {canEdit
            ? "Keys are encrypted with a master key held outside the database, and nobody can read one back, including you and us. A lost key is replaced rather than recovered."
            : "Only an owner or admin can connect or change a provider."}
        </Text>
      </Row>

      <ConnectionDrawer
        entry={openEntry}
        open={isDrawerOpen && openEntry !== null}
        onOpenChange={setIsDrawerOpen}
        canEdit={canEdit}
      />
    </PageBody>
  );
}
