"use client";

import type { McpToolChoice } from "@voxai/core";
import { Button, Checkbox, Disclosure, Row, Stack, Text } from "@voxai/ui";
import type { McpToolSummary } from "../../lib/agent-queries";

/**
 * Which of one app's tools an agent may use.
 *
 * Folded away under a one-line summary ("All 18 tools" or "3 of 18 tools"), because
 * most agents keep every tool and the list can be long. No choice stored means every
 * tool, including ones the app adds later; once someone unticks a tool the agent keeps
 * exactly the ticked ones, so a tool the app adds later stays off until it is chosen.
 */

export type McpToolPickerProps = {
  serverName: string;
  tools: readonly McpToolSummary[];
  /** This agent's choice for the server, or undefined for every tool. */
  choice: McpToolChoice | undefined;
  serverId: string;
  onChange: (next: McpToolChoice | undefined) => void;
};

export function McpToolPicker({
  serverName,
  tools,
  choice,
  serverId,
  onChange,
}: McpToolPickerProps) {
  if (tools.length === 0) return null;
  const chosen = choice === undefined ? tools.map((tool) => tool.name) : choice.tools;
  const summary =
    choice === undefined
      ? `All ${tools.length} ${tools.length === 1 ? "tool" : "tools"}`
      : `${chosen.length} of ${tools.length} tools`;

  const toggle = (name: string, isOn: boolean) => {
    const next = isOn ? [...chosen, name] : chosen.filter((entry) => entry !== name);
    // Ticking every tool again goes back to "all", which also picks up new ones.
    onChange(next.length === tools.length ? undefined : { serverId, tools: next });
  };

  return (
    <Disclosure label={`Tools this agent may use from ${serverName}`} meta={summary}>
      <Stack gap="sm">
        <Row gap="sm">
          <Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>
            Allow all
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onChange({ serverId, tools: [] })}>
            Allow none
          </Button>
        </Row>
        {tools.map((tool) => (
          <Checkbox
            key={tool.name}
            checked={chosen.includes(tool.name)}
            onChange={(event) => toggle(tool.name, event.target.checked)}
            label={
              <Stack gap="xs">
                <Text as="span" size="sm" weight="medium" mono>
                  {tool.name}
                </Text>
                {tool.description === "" ? null : (
                  <Text as="span" size="xs" tone="muted" clamp={2}>
                    {tool.description}
                  </Text>
                )}
              </Stack>
            }
          />
        ))}
      </Stack>
    </Disclosure>
  );
}
