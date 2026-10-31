"use client";

import Link from "next/link";
import { BookOpen01Icon, Plug01Icon, WrenchIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  ButtonLink,
  Card,
  EmptyState,
  Fieldset,
  HelpText,
  Icon,
  OptionRow,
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
 * What the agent can do beyond talking: call the HTTP tools and the apps the workspace
 * has set up, book appointments, search the web, and quote from knowledge bases.
 *
 * Every one of these is set up for the workspace elsewhere, on the Tools, Connections and
 * Knowledge pages, and only turned on here. Handing a call to a person is on Phone, next
 * to the carrier that decides whether it can be done.
 *
 * A server whose last connection failed, and a disabled HTTP tool, are still listed with
 * their state shown. Hiding them would leave someone hunting for a thing they know they
 * added, and the reason it will not work is exactly what they need to see.
 */

export type ToolsTabProps = {
  /**
   * The transfer settings, for a screen that has no Phone card of its own to put them in,
   * such as the guided setup. The builder leaves it out: it sets transfer under Phone.
   */
  transfer?: TransferFieldsProps;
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
    <Stack gap="xl">
      {transfer === undefined ? null : (
        <Fieldset
          variant="group"
          legend="Transfer to a person"
          hint="Hands the caller to a colleague when they ask for one, or when the agent cannot help."
        >
          <TransferFields {...transfer} />
        </Fieldset>
      )}

      <Stack gap="sm">
        <Row gap="md" align="baseline" justify="between">
          <Text as="span" size="sm" weight="semibold">
            Tools this agent can use
          </Text>
          {tools.length === 0 ? null : (
            <Text as="span" size="xs" tone="subtle">
              {selectedToolIds.length} of {tools.length} attached
            </Text>
          )}
        </Row>
        <HelpText>
          Requests to your own systems, such as booking an appointment. The model decides when to
          use each, from its description.
        </HelpText>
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
          <Stack as="ul" gap="sm" aria-label="Custom tools" className="m-0 list-none p-0">
            {tools.map((tool) => {
              const isOn = selectedToolIds.includes(tool.id);
              return (
                <OptionRow
                  key={tool.id}
                  as="li"
                  selected={isOn}
                  icon={<Icon icon={WrenchIcon} size="sm" />}
                  title={
                    <Row gap="sm" align="center">
                      <Text as="span" size="sm" weight="semibold" mono>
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
                  }
                  description={tool.description}
                  trailing={
                    <Switch
                      label={`Attach ${tool.name}`}
                      labelHidden
                      checked={isOn}
                      onChange={(event) =>
                        onToolsChange(toggle(selectedToolIds, tool.id, event.target.checked))
                      }
                    />
                  }
                />
              );
            })}
          </Stack>
        )}
        {toolsError === undefined ? null : (
          <Text size="xs" tone="danger" role="alert">
            {toolsError}
          </Text>
        )}
        {tools.length === 0 ? null : (
          <Row>
            <TextLink as={Link} href="/tools/custom/new">
              Create another tool
            </TextLink>
          </Row>
        )}
      </Stack>

      <Fieldset
        variant="group"
        legend="Appointment booking"
        hint="Checks free times in your calendar and books one while the caller is on the line."
      >
        <CalendarFields {...calendar} />
      </Fieldset>

      <Fieldset
        variant="group"
        legend="Knowledge bases"
        hint="Documents the agent looks things up in, so it answers from your material."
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
          <Stack as="ul" gap="sm" aria-label="Knowledge bases" className="m-0 list-none p-0">
            {knowledgeBases.map((base) => {
              const isOn = selectedKnowledgeBaseIds.includes(base.id);
              return (
                <OptionRow
                  key={base.id}
                  as="li"
                  selected={isOn}
                  icon={<Icon icon={BookOpen01Icon} size="sm" />}
                  title={
                    <Row gap="sm" align="center">
                      <Text as="span" size="sm" weight="semibold">
                        {base.name}
                      </Text>
                      <Badge size="sm" tone={knowledgeBaseTone(base.status)}>
                        {base.status}
                      </Badge>
                    </Row>
                  }
                  description={
                    <>
                      {base.description}
                      {/*
                        Attaching a base that is still ingesting is allowed — it will
                        work once ingest finishes — but until then retrieval finds
                        nothing, which looks like the agent ignoring the document.
                      */}
                      {base.status === "ready" ? null : (
                        <Text
                          as="span"
                          size="xs"
                          tone={base.status === "failed" ? "danger" : "muted"}
                        >
                          {base.description === null ? "" : " "}
                          {base.status === "failed"
                            ? "Ingest failed, so there is nothing to retrieve. Re-upload it from the Knowledge page."
                            : "Still processing. The agent will find nothing in it until that finishes."}
                        </Text>
                      )}
                    </>
                  }
                  trailing={
                    <Switch
                      label={`Attach ${base.name}`}
                      labelHidden
                      checked={isOn}
                      onChange={(event) =>
                        onKnowledgeBasesChange(
                          toggle(selectedKnowledgeBaseIds, base.id, event.target.checked),
                        )
                      }
                    />
                  }
                />
              );
            })}
          </Stack>
        )}
        {knowledgeBasesError === undefined ? null : (
          <Text size="xs" tone="danger" role="alert">
            {knowledgeBasesError}
          </Text>
        )}
      </Fieldset>

      <Fieldset
        variant="group"
        legend="Apps and web search"
        hint="Outside services the agent may call. Each tool inside an app can be allowed or held back."
      >
        <Stack gap="xs">
          <Switch
            label="Search the web during calls"
            hint="Looks up current facts the prompt does not cover. Each search adds a second or two, and the agent says it is checking first."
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
        </Stack>

        {mcpServers.length === 0 ? (
          <Card padding="none">
            <EmptyState
              compact
              icon={<Icon icon={Plug01Icon} size="lg" />}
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
          <Stack gap="sm">
            <Stack as="ul" gap="sm" aria-label="Apps" className="m-0 list-none p-0">
              {mcpServers.map((server) => {
                const isOn = selectedMcpServerIds.includes(server.id);
                const choice = mcpToolChoices.find((entry) => entry.serverId === server.id);
                return (
                  <OptionRow
                    key={server.id}
                    as="li"
                    selected={isOn}
                    icon={<Icon icon={Plug01Icon} size="sm" />}
                    title={server.name}
                    description={
                      server.lastErrorMessage === null
                        ? `${server.tools.length} ${server.tools.length === 1 ? "tool" : "tools"} available`
                        : "Not working right now. Sign in again on the Tools and apps page."
                    }
                    trailing={
                      <Switch
                        label={`Use ${server.name}`}
                        labelHidden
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
                    }
                  >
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
                    ) : undefined}
                  </OptionRow>
                );
              })}
            </Stack>
            {mcpServersError === undefined ? null : (
              <Text size="xs" tone="danger" role="alert">
                {mcpServersError}
              </Text>
            )}
            {connectApp === undefined ? null : <Row>{connectApp}</Row>}
          </Stack>
        )}
      </Fieldset>
    </Stack>
  );
}
