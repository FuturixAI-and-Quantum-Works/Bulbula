"use client";

import Link from "next/link";
import { BookOpen01Icon, WrenchIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  ButtonLink,
  Card,
  Checkbox,
  EmptyState,
  Fieldset,
  HelpText,
  Icon,
  Row,
  Stack,
  Switch,
  Text,
  TextLink,
} from "@voxai/ui";
import type { McpToolChoice } from "@voxai/core";
import type { KnowledgeBaseOption, McpServerOption, ToolOption } from "../../lib/agent-queries";
import { CalendarFields, type CalendarFieldsProps } from "./CalendarFields";
import { McpToolPicker } from "./McpToolPicker";
import { TransferFields, type TransferFieldsProps } from "./TransferFields";

/**
 * What the agent can do beyond talking: search the web, call its MCP servers' tools and
 * its HTTP tools, and quote from knowledge bases.
 *
 * Every one of these is set up for the workspace elsewhere, on the Tools, Connections and
 * Knowledge pages, and only turned on here. A tool used to sit inside a checkbox list
 * here alongside the screen that builds it, which made a long tab unusable.
 *
 * A server whose last connection failed, and a disabled HTTP tool, are still listed with
 * their state shown. Hiding them would leave someone hunting for a thing they know they
 * added, and the reason it will not work is exactly what they need to see.
 */

export type ToolsTabProps = {
  /** The transfer settings and what the agent's carrier can do. See `TransferFields`. */
  transfer: TransferFieldsProps;
  /** The calendar the agent books into. See `CalendarFields`. */
  calendar: CalendarFieldsProps;
  webSearch: boolean;
  onWebSearchChange: (next: boolean) => void;
  /** The workspace's connected search provider's name, or null when it has none. */
  searchProviderName: string | null;
  mcpServers: readonly McpServerOption[];
  selectedMcpServerIds: readonly string[];
  onMcpServersChange: (next: readonly string[]) => void;
  /** Which tools of each app the agent may use. See `McpToolPicker`. */
  mcpToolChoices: readonly McpToolChoice[];
  onMcpToolChoicesChange: (next: readonly McpToolChoice[]) => void;
  /**
   * Opens the app connector without leaving the page, so unsaved settings are kept.
   * Absent where connecting in place is not offered.
   */
  connectApp?: React.ReactNode;
  tools: readonly ToolOption[];
  knowledgeBases: readonly KnowledgeBaseOption[];
  selectedToolIds: readonly string[];
  selectedKnowledgeBaseIds: readonly string[];
  onToolsChange: (next: readonly string[]) => void;
  onKnowledgeBasesChange: (next: readonly string[]) => void;
  toolsError?: string | undefined;
  knowledgeBasesError?: string | undefined;
  mcpServersError?: string | undefined;
};

/** Adds or removes an id, preserving the rest. */
function toggle(ids: readonly string[], id: string, isOn: boolean): readonly string[] {
  return isOn ? [...ids, id] : ids.filter((entry) => entry !== id);
}

/**
 * A knowledge base's ingest state as a badge tone.
 *
 * `pending` and `processing` are neutral rather than warnings: they are the normal
 * path a freshly uploaded document takes, and colouring them amber would imply
 * something needs attention.
 */
function knowledgeBaseTone(status: string): "neutral" | "success" | "danger" {
  if (status === "ready") {
    return "success";
  }
  return status === "failed" ? "danger" : "neutral";
}

export function ToolsTab({
  transfer,
  calendar,
  webSearch,
  onWebSearchChange,
  searchProviderName,
  mcpServers,
  selectedMcpServerIds,
  onMcpServersChange,
  mcpToolChoices,
  onMcpToolChoicesChange,
  connectApp,
  tools,
  knowledgeBases,
  selectedToolIds,
  selectedKnowledgeBaseIds,
  onToolsChange,
  onKnowledgeBasesChange,
  toolsError,
  knowledgeBasesError,
  mcpServersError,
}: ToolsTabProps) {
  return (
    <Stack gap="xxl">
      <Fieldset
        legend="Transfer to a person"
        hint="Hands the caller to a colleague when they ask for one, or when the agent cannot help."
      >
        <TransferFields {...transfer} />
      </Fieldset>

      <Fieldset
        legend="Appointments"
        hint="Checks free times in your calendar and books one while the caller is on the line."
      >
        <CalendarFields {...calendar} />
      </Fieldset>

      <Fieldset
        legend="Web search"
        hint="Looks up current facts the prompt does not cover, such as news, prices or opening hours."
      >
        <Switch
          label="Search the web during calls"
          hint="Each search adds a second or two, and the agent says it is checking first."
          labelFirst
          checked={webSearch}
          // Left on when already on without a provider, so it can still be switched off.
          disabled={searchProviderName === null && !webSearch}
          onChange={(event) => onWebSearchChange(event.target.checked)}
        />
        {searchProviderName === null ? (
          <HelpText tone={webSearch ? "error" : "muted"}>
            {webSearch
              ? "No search provider is connected, so the agent cannot search until one is. "
              : "Connect a search provider to turn this on. "}
            <TextLink as={Link} href="/connections">
              Connect Exa
            </TextLink>
          </HelpText>
        ) : (
          <HelpText>Searches with {searchProviderName}.</HelpText>
        )}
      </Fieldset>

      <Fieldset
        legend="Apps"
        hint="Apps such as HubSpot or Notion, whose tools the agent can use during a call. Choose which tools each agent may use."
      >
        {mcpServers.length === 0 ? (
          <Card padding="none">
            <EmptyState
              compact
              icon={<Icon icon={WrenchIcon} size="lg" />}
              title="No apps connected yet"
              description="Connect your CRM, docs or project tool, and the agent can look things up or act in it while it talks."
              action={
                connectApp ?? (
                  <ButtonLink as={Link} href="/tools" variant="secondary">
                    Connect an app
                  </ButtonLink>
                )
              }
            />
          </Card>
        ) : (
          <Stack gap="md">
            {mcpServers.map((server) => {
              const isOn = selectedMcpServerIds.includes(server.id);
              const choice = mcpToolChoices.find((entry) => entry.serverId === server.id);
              return (
                <Card key={server.id} variant="sunken" padding="md">
                  <Stack gap="sm">
                    <Switch
                      label={server.name}
                      hint={
                        server.lastErrorMessage === null
                          ? `${server.tools.length} ${server.tools.length === 1 ? "tool" : "tools"} available`
                          : "Not working right now. Sign in again on the Tools and apps page."
                      }
                      labelFirst
                      checked={isOn}
                      onChange={(event) => {
                        const next = event.target.checked;
                        onMcpServersChange(toggle(selectedMcpServerIds, server.id, next));
                        // A choice for an app the agent no longer uses is forgotten, so
                        // turning it back on starts from every tool.
                        if (!next && choice !== undefined) {
                          onMcpToolChoicesChange(
                            mcpToolChoices.filter((entry) => entry.serverId !== server.id),
                          );
                        }
                      }}
                    />
                    {isOn ? (
                      <McpToolPicker
                        serverId={server.id}
                        serverName={server.name}
                        tools={server.tools}
                        choice={choice}
                        onChange={(next) =>
                          onMcpToolChoicesChange([
                            ...mcpToolChoices.filter((entry) => entry.serverId !== server.id),
                            ...(next === undefined ? [] : [next]),
                          ])
                        }
                      />
                    ) : null}
                  </Stack>
                </Card>
              );
            })}
            {mcpServersError === undefined ? null : (
              <Text size="xs" tone="danger" role="alert">
                {mcpServersError}
              </Text>
            )}
            {connectApp === undefined ? null : <Row>{connectApp}</Row>}
          </Stack>
        )}
      </Fieldset>

      <Fieldset
        legend="Custom tools"
        hint="Requests to your own systems, such as booking an appointment. Each agent picks its own; the model decides when, from each description."
      >
        {tools.length === 0 ? (
          <Card padding="none">
            <EmptyState
              compact
              icon={<Icon icon={WrenchIcon} size="lg" />}
              title="No custom tools in this workspace"
              description="Make a tool for anything your systems can do during a call, such as booking an appointment or creating a lead."
              action={
                <ButtonLink as={Link} href="/tools/custom/new" variant="secondary">
                  Create a tool
                </ButtonLink>
              }
            />
          </Card>
        ) : (
          <Stack gap="sm">
            {tools.map((tool) => (
              <Checkbox
                key={tool.id}
                checked={selectedToolIds.includes(tool.id)}
                onChange={(event) =>
                  onToolsChange(toggle(selectedToolIds, tool.id, event.target.checked))
                }
                label={
                  <Stack gap="xs">
                    <Row gap="sm" align="center">
                      <Text as="span" size="sm" weight="medium" mono>
                        {tool.name}
                      </Text>
                      <Badge size="sm" tone="neutral">
                        {tool.kind}
                      </Badge>
                      {/*
                        A tool the workspace has switched off can still be attached,
                        because the attachment outlives the switch — but it will not
                        fire, and that has to be visible here rather than discovered
                        on a call.
                      */}
                      {tool.enabled ? null : (
                        <Badge size="sm" tone="warning">
                          Disabled
                        </Badge>
                      )}
                    </Row>
                    <Text size="xs" tone="muted">
                      {tool.description}
                    </Text>
                  </Stack>
                }
              />
            ))}
            {toolsError === undefined ? null : (
              <Text size="xs" tone="danger" role="alert">
                {toolsError}
              </Text>
            )}
            <TextLink as={Link} href="/tools/custom/new">
              Create another tool
            </TextLink>
          </Stack>
        )}
      </Fieldset>

      <Fieldset
        legend="Knowledge bases"
        hint="Documents the agent can retrieve from, so it answers from your material."
      >
        {knowledgeBases.length === 0 ? (
          <Card padding="none">
            <EmptyState
              compact
              icon={<Icon icon={BookOpen01Icon} size="lg" />}
              title="No knowledge bases yet"
              description="Upload a policy document or a product list and the agent can quote from it mid-call instead of guessing."
              action={
                <ButtonLink as={Link} href="/knowledge" variant="secondary">
                  Add a knowledge base
                </ButtonLink>
              }
            />
          </Card>
        ) : (
          <Stack gap="sm">
            {knowledgeBases.map((base) => (
              <Checkbox
                key={base.id}
                checked={selectedKnowledgeBaseIds.includes(base.id)}
                onChange={(event) =>
                  onKnowledgeBasesChange(
                    toggle(selectedKnowledgeBaseIds, base.id, event.target.checked),
                  )
                }
                label={
                  <Stack gap="xs">
                    <Row gap="sm" align="center">
                      <Text as="span" size="sm" weight="medium">
                        {base.name}
                      </Text>
                      <Badge size="sm" tone={knowledgeBaseTone(base.status)}>
                        {base.status}
                      </Badge>
                    </Row>
                    {base.description === null ? null : (
                      <Text size="xs" tone="muted">
                        {base.description}
                      </Text>
                    )}
                    {/*
                      Attaching a base that is still ingesting is allowed — it will
                      work once ingest finishes — but until then retrieval finds
                      nothing, which looks like the agent ignoring the document.
                    */}
                    {base.status === "ready" ? null : (
                      <Text size="xs" tone={base.status === "failed" ? "danger" : "muted"}>
                        {base.status === "failed"
                          ? "Ingest failed, so there is nothing to retrieve. Re-upload it from the Knowledge page."
                          : "Still processing. The agent will find nothing in it until that finishes."}
                      </Text>
                    )}
                  </Stack>
                }
              />
            ))}
            {knowledgeBasesError === undefined ? null : (
              <Text size="xs" tone="danger" role="alert">
                {knowledgeBasesError}
              </Text>
            )}
          </Stack>
        )}
      </Fieldset>
    </Stack>
  );
}
