"use client";

import Link from "next/link";
import {
  BookOpen01Icon,
  Calendar03Icon,
  CallOutgoing01Icon,
  GlobalIcon,
  PlugSocketIcon,
  WrenchIcon,
} from "@hugeicons/core-free-icons";
import {
  calendarProviders,
  defaultCalendarSchedule,
  searchProviders,
  type CalendarConfig,
} from "@voxai/core";
import {
  Badge,
  Checkbox,
  Icon,
  RowList,
  Row,
  SettingRow,
  Stack,
  Switch,
  Text,
  TextLink,
} from "@voxai/ui";
import type { FieldErrors } from "../../lib/action-result";
import type { KnowledgeBaseOption, McpServerOption, ToolOption } from "../../lib/agent-queries";
import { CalendarFields } from "../agent-builder/CalendarFields";
import { DEFAULT_TRANSFER, TransferFields } from "../agent-builder/TransferFields";
import type { OpenAbility, SetupState } from "./setup-state";

/**
 * Step four: what the agent can do beyond talking.
 *
 * Six switches, all optional. A switch that needs a choice behind it opens the choice
 * under its own row: the number to transfer to, the calendar to book into, which
 * knowledge bases, apps and tools to use. The finer settings, such as opening hours and
 * which tools of an app are allowed, are the builder's, and the agent starts with sensible
 * defaults for them.
 *
 * Every one of these is set up for the workspace elsewhere and only turned on here, so a
 * list that is empty says where to add the first one.
 */

export type SetupAbilitiesStepProps = {
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  errors: FieldErrors;
  /** Whether the chosen carrier can transfer a live call, and what it is called. */
  carrierSupportsTransfer: boolean;
  carrierName: string;
  /** The calendars the workspace has connected. */
  connectedProviders: ReadonlySet<string>;
  mcpServers: readonly McpServerOption[];
  tools: readonly ToolOption[];
  knowledgeBases: readonly KnowledgeBaseOption[];
  /** Opens the app connector without leaving the flow. */
  connectApp: React.ReactNode;
};

function toggled(ids: readonly string[], id: string, isOn: boolean): readonly string[] {
  return isOn ? [...ids, id] : ids.filter((entry) => entry !== id);
}

export function SetupAbilitiesStep({
  state,
  onChange,
  errors,
  carrierSupportsTransfer,
  carrierName,
  connectedProviders,
  mcpServers,
  tools,
  knowledgeBases,
  connectApp,
}: SetupAbilitiesStepProps) {
  const calendars = calendarProviders
    .filter((provider) => connectedProviders.has(provider.id))
    .map((provider) => ({ id: provider.id, name: provider.name }));
  const searchProviderName =
    searchProviders.find((provider) => connectedProviders.has(provider.id))?.name ?? null;

  const isOpen = (ability: OpenAbility, picked: number): boolean =>
    state.openAbilities.includes(ability) || picked > 0;
  const setOpen = (ability: OpenAbility, isOn: boolean): readonly OpenAbility[] =>
    isOn
      ? [...state.openAbilities.filter((entry) => entry !== ability), ability]
      : state.openAbilities.filter((entry) => entry !== ability);

  /** Opens or closes an ability's choices. Closing forgets what was picked, so on again starts clean. */
  const switchAbility = (ability: OpenAbility, isOn: boolean, forgotten: Partial<SetupState>) => {
    if (isOn) onChange({ openAbilities: setOpen(ability, true) });
    else onChange({ openAbilities: setOpen(ability, false), ...forgotten });
  };

  const isKnowledgeOn = isOpen("knowledge", state.knowledgeBaseIds.length);
  const isAppsOn = isOpen("apps", state.mcpServerIds.length);
  const isToolsOn = isOpen("tools", state.toolIds.length);

  const calendarName = calendars.find((option) => option.id === state.calendar?.provider)?.name;

  return (
    <Stack gap="md">
      <RowList label="Abilities">
        <SettingRow
          icon={<Icon icon={CallOutgoing01Icon} size="sm" />}
          title="Transfer to a person"
          description="Hands the caller to a colleague when they ask for one."
          control={
            <Switch
              label="Transfer to a person"
              labelHidden
              checked={state.transfer !== undefined}
              onChange={(event) =>
                onChange({ transfer: event.target.checked ? DEFAULT_TRANSFER : undefined })
              }
            />
          }
        >
          {state.transfer === undefined ? null : (
            <TransferFields
              switchHidden
              value={state.transfer}
              onChange={(next) => onChange({ transfer: next })}
              carrierSupportsTransfer={carrierSupportsTransfer}
              carrierName={carrierName}
              errorFor={(field) => errors[`transfer.${field}`]}
            />
          )}
        </SettingRow>

        <SettingRow
          icon={<Icon icon={Calendar03Icon} size="sm" />}
          title="Book appointments"
          description="Checks free times and books a visit while the caller is on the line."
          note={
            calendars.length === 0 && state.calendar === undefined ? (
              <>
                Connect Google Calendar, Cal.com or Calendly first.{" "}
                <TextLink as={Link} href="/connections" tone="accent">
                  Connect a calendar
                </TextLink>
              </>
            ) : state.calendar !== undefined && state.calendar.eventTypeId !== "" ? (
              [calendarName, state.calendar.eventTypeName].filter(Boolean).join(" · ")
            ) : undefined
          }
          control={
            <Switch
              label="Book appointments"
              labelHidden
              checked={state.calendar !== undefined}
              disabled={calendars.length === 0 && state.calendar === undefined}
              onChange={(event) => {
                if (!event.target.checked) {
                  onChange({ calendar: undefined });
                  return;
                }
                const first = calendars[0];
                if (first === undefined) return;
                const next: CalendarConfig = {
                  provider: first.id,
                  eventTypeId: "",
                  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                };
                // A calendar with no hours of its own starts open on a typical week.
                if (first.id === "google-calendar") next.schedule = defaultCalendarSchedule;
                onChange({ calendar: next });
              }}
            />
          }
        >
          {state.calendar === undefined ? null : (
            <CalendarFields
              scheduleHidden
              value={state.calendar}
              onChange={(next) => onChange({ calendar: next })}
              connected={calendars}
              defaultTimeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
              errorFor={(field) => errors[`calendar.${field}`]}
            />
          )}
        </SettingRow>

        <SettingRow
          icon={<Icon icon={BookOpen01Icon} size="sm" />}
          title="Knowledge bases"
          description="Answers from your documents, such as clinic FAQs and test guides."
          control={
            <Switch
              label="Knowledge bases"
              labelHidden
              checked={isKnowledgeOn}
              onChange={(event) =>
                switchAbility("knowledge", event.target.checked, { knowledgeBaseIds: [] })
              }
            />
          }
        >
          {!isKnowledgeOn ? null : knowledgeBases.length === 0 ? (
            <Text size="sm" tone="muted">
              No knowledge bases yet.{" "}
              <TextLink as={Link} href="/knowledge" tone="accent">
                Add a knowledge base
              </TextLink>
            </Text>
          ) : (
            <Stack gap="sm">
              {knowledgeBases.map((base) => (
                <Checkbox
                  key={base.id}
                  checked={state.knowledgeBaseIds.includes(base.id)}
                  onChange={(event) =>
                    onChange({
                      knowledgeBaseIds: toggled(
                        state.knowledgeBaseIds,
                        base.id,
                        event.target.checked,
                      ),
                    })
                  }
                  label={
                    <Stack gap="xs">
                      <Row gap="sm" align="center">
                        <Text as="span" size="sm" weight="medium">
                          {base.name}
                        </Text>
                        <Badge
                          size="sm"
                          tone={
                            base.status === "ready"
                              ? "success"
                              : base.status === "failed"
                                ? "danger"
                                : "neutral"
                          }
                        >
                          {base.status}
                        </Badge>
                      </Row>
                      {base.description === null ? null : (
                        <Text size="xs" tone="muted">
                          {base.description}
                        </Text>
                      )}
                      {/* Attaching one that is not ready is allowed, so say what it will do. */}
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
            </Stack>
          )}
        </SettingRow>

        <SettingRow
          icon={<Icon icon={PlugSocketIcon} size="sm" />}
          title="Apps"
          description="Uses tools from apps like HubSpot or Notion during a call."
          control={
            <Switch
              label="Apps"
              labelHidden
              checked={isAppsOn}
              onChange={(event) =>
                switchAbility("apps", event.target.checked, {
                  mcpServerIds: [],
                  mcpToolChoices: [],
                })
              }
            />
          }
        >
          {!isAppsOn ? null : (
            <Stack gap="sm">
              {mcpServers.length === 0 ? (
                <Text size="sm" tone="muted">
                  No apps connected yet.
                </Text>
              ) : (
                mcpServers.map((server) => (
                  <Checkbox
                    key={server.id}
                    checked={state.mcpServerIds.includes(server.id)}
                    onChange={(event) =>
                      onChange({
                        mcpServerIds: toggled(state.mcpServerIds, server.id, event.target.checked),
                      })
                    }
                    label={
                      <Row gap="sm" align="center">
                        <Text as="span" size="sm" weight="medium">
                          {server.name}
                        </Text>
                        <Text
                          as="span"
                          size="xs"
                          tone={server.lastErrorMessage === null ? "subtle" : "warning"}
                        >
                          {server.lastErrorMessage === null
                            ? `${server.tools.length} ${server.tools.length === 1 ? "tool" : "tools"}`
                            : "Not working right now"}
                        </Text>
                      </Row>
                    }
                  />
                ))
              )}
              <Row>{connectApp}</Row>
            </Stack>
          )}
        </SettingRow>

        <SettingRow
          icon={<Icon icon={WrenchIcon} size="sm" />}
          title="Custom tools"
          description="Sends requests to your own systems, such as a booking service."
          control={
            <Switch
              label="Custom tools"
              labelHidden
              checked={isToolsOn}
              onChange={(event) => switchAbility("tools", event.target.checked, { toolIds: [] })}
            />
          }
        >
          {!isToolsOn ? null : tools.length === 0 ? (
            <Text size="sm" tone="muted">
              No custom tools in this workspace.{" "}
              <TextLink as={Link} href="/tools/new" tone="accent">
                Create a tool
              </TextLink>
            </Text>
          ) : (
            <Stack gap="sm">
              {tools.map((tool) => (
                <Checkbox
                  key={tool.id}
                  checked={state.toolIds.includes(tool.id)}
                  onChange={(event) =>
                    onChange({ toolIds: toggled(state.toolIds, tool.id, event.target.checked) })
                  }
                  label={
                    <Stack gap="xs">
                      <Row gap="sm" align="center">
                        <Text as="span" size="sm" weight="medium" mono>
                          {tool.name}
                        </Text>
                        {/* Attached but switched off in the workspace: it will not fire. */}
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
            </Stack>
          )}
        </SettingRow>

        <SettingRow
          icon={<Icon icon={GlobalIcon} size="sm" />}
          title="Web search"
          description="Looks up current facts the instructions do not cover."
          note={
            searchProviderName === null && !state.webSearch ? (
              <>
                Connect a search provider to turn this on.{" "}
                <TextLink as={Link} href="/connections" tone="accent">
                  Connect Exa
                </TextLink>
              </>
            ) : searchProviderName === null ? undefined : (
              `Searches with ${searchProviderName}.`
            )
          }
          control={
            <Switch
              label="Web search"
              labelHidden
              checked={state.webSearch}
              disabled={searchProviderName === null && !state.webSearch}
              onChange={(event) => onChange({ webSearch: event.target.checked })}
            />
          }
        />
      </RowList>

      <Text size="sm" tone="subtle">
        Fine-tune hours, app permissions and tools later, in the agent's settings.
      </Text>
    </Stack>
  );
}
