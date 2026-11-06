"use client";

import { useEffect, useState } from "react";
import { PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Checkbox, HelpText, Icon, Row, SettingRow, Stack, Switch, Text } from "@voxai/ui";
import type { McpServerOption } from "../../../lib/agent-queries";
import { AddMcpServerDialog } from "../../AddMcpServerDialog";
import { McpToolPicker } from "../McpToolPicker";
import { toggled, type AbilityProps } from "./ability-props";

/**
 * The apps the agent may call during a call, such as a CRM or a docs tool, and which of
 * each app's tools it may use.
 *
 * An app connected from here is turned on once the refreshed list has it, because the server
 * list arrives after the dialog's own success. The dialog signs in through a pop-up, so the
 * unsaved settings on this page are kept.
 */

export type AbilityAppsProps = AbilityProps & {
  mcpServers: readonly McpServerOption[];
  /** Where an app's sign-in returns to. */
  appRedirectUri: string;
};

export function AbilityApps({
  config,
  updateConfig,
  errorFor,
  state,
  mcpServers,
  appRedirectUri,
}: AbilityAppsProps) {
  const [isOpened, setIsOpened] = useState(false);
  const [pendingApp, setPendingApp] = useState<string | null>(null);
  const isOn = state.isOn || isOpened;
  const error = errorFor("config.mcpServerIds");

  useEffect(() => {
    if (pendingApp === null) return;
    const server = mcpServers.find((candidate) => candidate.name === pendingApp);
    if (server === undefined) return;
    setPendingApp(null);
    setIsOpened(true);
    updateConfig((current) =>
      current.mcpServerIds.includes(server.id)
        ? current
        : { ...current, mcpServerIds: [...current.mcpServerIds, server.id] },
    );
  }, [mcpServers, pendingApp, updateConfig]);

  function switchServer(server: McpServerOption, isChosen: boolean): void {
    updateConfig((current) => ({
      ...current,
      mcpServerIds: toggled(current.mcpServerIds, server.id, isChosen),
      // A choice for an app the agent no longer uses is forgotten, so turning it back on
      // starts from every tool.
      mcpToolChoices: isChosen
        ? current.mcpToolChoices
        : current.mcpToolChoices.filter((entry) => entry.serverId !== server.id),
    }));
  }

  return (
    <SettingRow
      icon={<Icon icon={PlugSocketIcon} size="sm" />}
      title="Apps"
      description={!state.isOn && isOpened ? "Choose which apps it may use." : state.line}
      control={
        <Switch
          label="Apps"
          labelHidden
          checked={isOn}
          onChange={(event) => {
            setIsOpened(event.target.checked);
            if (!event.target.checked) {
              updateConfig((current) => ({ ...current, mcpServerIds: [], mcpToolChoices: [] }));
            }
          }}
        />
      }
    >
      {!isOn ? null : (
        <Stack gap="md">
          {mcpServers.length === 0 ? (
            <Text size="sm" tone="muted">
              No apps connected yet. Connect one and the agent can look things up or act in it while
              it talks.
            </Text>
          ) : (
            <Stack gap="md">
              {mcpServers.map((server) => {
                const isChosen = config.mcpServerIds.includes(server.id);
                const choice = config.mcpToolChoices.find((entry) => entry.serverId === server.id);
                return (
                  <Stack key={server.id} gap="sm">
                    <Checkbox
                      checked={isChosen}
                      onChange={(event) => switchServer(server, event.target.checked)}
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
                              ? `${server.tools.length} ${server.tools.length === 1 ? "tool" : "tools"} available`
                              : "Not working right now. Sign in again on the Tools and apps page."}
                          </Text>
                        </Row>
                      }
                    />
                    {isChosen ? (
                      <McpToolPicker
                        serverId={server.id}
                        serverName={server.name}
                        tools={server.tools}
                        choice={choice}
                        onChange={(next) =>
                          updateConfig((current) => ({
                            ...current,
                            mcpToolChoices: [
                              ...current.mcpToolChoices.filter(
                                (entry) => entry.serverId !== server.id,
                              ),
                              ...(next === undefined ? [] : [next]),
                            ],
                          }))
                        }
                      />
                    ) : null}
                  </Stack>
                );
              })}
            </Stack>
          )}
          {error === undefined ? null : (
            <HelpText tone="error" role="alert">
              {error}
            </HelpText>
          )}
          <Row>
            <AddMcpServerDialog
              redirectUri={appRedirectUri}
              popup
              triggerVariant="secondary"
              onConnected={setPendingApp}
            />
          </Row>
        </Stack>
      )}
    </SettingRow>
  );
}
