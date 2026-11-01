"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft01Icon, Link01Icon, Search01Icon, WebhookIcon } from "@hugeicons/core-free-icons";
import { mcpDirectory, mcpDirectoryCategories, type McpDirectoryEntry } from "@voxai/core";
import {
  AddCard,
  Button,
  CatalogTile,
  Card,
  Heading,
  Icon,
  Input,
  Row,
  ScrollPanel,
  Stack,
  Text,
  toast,
} from "@voxai/ui";
import { appConnectedNote } from "../lib/mcp-sign-in-outcome";
import { McpConnectFields } from "./McpConnectFields";
import { useMcpConnect, type McpConnectedApp } from "./use-mcp-connect";

/**
 * The Add tool page: two ways to add something, a searchable catalog of apps, and the
 * form that connects the one picked, beside it.
 *
 * Picking an app opens its form in the side card without leaving the page, and picking
 * another swaps it. The sign-in opens in a small window, so the catalog and anything typed
 * stay where they are, and a toast says when it worked. What each form asks for is
 * in `useMcpConnect` and `McpConnectFields`, the same ones the agent page's dialog uses.
 */

export type AddToolCatalogProps = {
  /** The URL a server's sign-in returns to, for an app registered with the server. */
  redirectUri: string;
};

/** Widened from the literal tuple, so optional fields read as optional. */
const directoryEntries: readonly McpDirectoryEntry[] = mcpDirectory;

/** What connecting an app asks for, in a few words, for the tile. */
function setupNote(entry: McpDirectoryEntry): string {
  if (entry.pastedUrl !== undefined) return "Paste a URL";
  if (entry.signIn === "oauth_app") return "Needs an app";
  if (entry.signIn === "api_key") return "API key";
  if (entry.signIn === "oauth") return "Sign in";
  return "No sign-in";
}

function matchesQuery(entry: McpDirectoryEntry, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === "") return true;
  return (
    entry.name.toLocaleLowerCase().includes(needle) ||
    entry.description.toLocaleLowerCase().includes(needle)
  );
}

export function AddToolCatalog({ redirectUri }: AddToolCatalogProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");

  // The toast says it worked and offers the next place to go; the side card goes back to
  // choosing, ready for another app, so nothing about the result needs a spot on the page.
  function handleConnected(app: McpConnectedApp): void {
    toast.success(`${app.name} connected`, {
      description: appConnectedNote(app.toolCount),
      action: { label: "Go to Tools and apps", onClick: () => router.push("/tools") },
    });
    connect.reset();
    router.refresh();
  }

  const connect = useMcpConnect({ popup: true, onConnected: handleConnected });
  const { step, entry } = connect;

  function pick(next: McpDirectoryEntry | null): void {
    connect.choose(next);
  }

  const groups = mcpDirectoryCategories
    .map((category) => ({
      category,
      entries: directoryEntries.filter(
        (candidate) => candidate.category === category.id && matchesQuery(candidate, query),
      ),
    }))
    .filter((group) => group.entries.length > 0);

  return (
    <Row gap="xl" align="start" className="grid grid-cols-1 xl:grid-cols-[2fr_1fr]">
      <Stack gap="lg" as="section" aria-label="Choose what to add">
        <Row gap="md" align="stretch">
          <AddCard
            as={Link}
            href="/tools/custom/new"
            mark={<Icon icon={WebhookIcon} />}
            title="Custom tool"
            description="A request your agent makes to your own system, such as booking an appointment."
          />
          <AddCard
            mark={<Icon icon={Link01Icon} />}
            title="Another server, by URL"
            description="Any MCP server, by its address, with a key if it asks for one."
            onClick={() => pick(null)}
          />
        </Row>

        <Input
          type="search"
          aria-label="Search apps"
          placeholder={`Search ${directoryEntries.length} apps, such as HubSpot or Notion`}
          startAdornment={<Icon icon={Search01Icon} />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />

        <ScrollPanel label="App catalog">
          {groups.length === 0 ? (
            <Stack gap="sm">
              <Text size="sm" weight="medium">
                No app matches “{query.trim()}”
              </Text>
              <Text size="sm" tone="muted">
                Try the app&apos;s other name, or add its server by URL.
              </Text>
              <Row>
                <Button variant="secondary" size="sm" onClick={() => pick(null)}>
                  Add a server by URL
                </Button>
              </Row>
            </Stack>
          ) : (
            <Stack gap="xl">
              {groups.map((group) => (
                <Stack
                  key={group.category.id}
                  gap="sm"
                  as="section"
                  aria-label={group.category.label}
                >
                  <Text eyebrow size="xs" tone="subtle">
                    {group.category.label}
                  </Text>
                  <Row gap="md" align="stretch" className="grid grid-cols-1 sm:grid-cols-2">
                    {group.entries.map((candidate) => (
                      <CatalogTile
                        key={candidate.id}
                        mark={candidate.name.charAt(0)}
                        name={candidate.name}
                        note={setupNote(candidate)}
                        description={candidate.description}
                        pressed={entry?.id === candidate.id}
                        onClick={() => pick(candidate)}
                      />
                    ))}
                  </Row>
                </Stack>
              ))}
            </Stack>
          )}
        </ScrollPanel>
      </Stack>

      <Card as="aside" aria-label={entry === null ? "Connect an app" : `Connect ${entry.name}`}>
        {step.kind === "pick" ? (
          <Stack gap="xs">
            <Heading level={2} size="sm">
              Connect an app
            </Heading>
            <Text size="sm" tone="muted">
              Pick an app from the list, or add a server by its URL. Bulbula connects, lists the
              server&apos;s tools, and you turn it on for each agent that should use it.
            </Text>
          </Stack>
        ) : (
          <Stack gap="lg">
            <Row gap="md" justify="between">
              <Button
                variant="ghost"
                size="sm"
                startIcon={<Icon icon={ArrowLeft01Icon} />}
                onClick={connect.back}
              >
                Back
              </Button>
              <Text size="xs" tone="subtle">
                Step 2 of 2
              </Text>
            </Row>

            <Stack gap="xs">
              <Heading level={2} size="sm">
                {entry === null ? "Add an MCP server" : `Connect ${entry.name}`}
              </Heading>
              <Text size="sm" tone="muted">
                Bulbula connects now and lists the server&apos;s tools.
              </Text>
            </Stack>

            <McpConnectFields connect={connect} redirectUri={redirectUri} />

            <Button
              variant="primary"
              size="lg"
              fullWidth
              loading={connect.isBusy}
              disabled={!connect.canSubmit}
              onClick={connect.submit}
            >
              {connect.submitLabel}
            </Button>

            <Text size="xs" tone="subtle">
              The sign-in opens in a small window, so what you have typed stays here. If it fails,
              the window names the cause, such as a refused client ID, and you can sign in again.
            </Text>
          </Stack>
        )}
      </Card>
    </Row>
  );
}
