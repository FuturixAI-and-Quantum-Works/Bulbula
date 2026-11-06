"use client";

import { useState } from "react";
import Link from "next/link";
import { WrenchIcon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Checkbox,
  HelpText,
  Icon,
  Row,
  SettingRow,
  Stack,
  Switch,
  Text,
  TextLink,
} from "@voxai/ui";
import type { ToolOption } from "../../../lib/agent-queries";
import { toggled, type AbilityProps } from "./ability-props";

/**
 * The workspace's own tools, as requests to systems the person runs. A tool that has been
 * switched off in the workspace can still be attached, because the attachment outlives the
 * switch, but it will not fire, and that has to be visible here rather than discovered on a
 * call.
 */

export type AbilityToolsProps = AbilityProps & {
  tools: readonly ToolOption[];
};

export function AbilityTools({ config, updateConfig, errorFor, state, tools }: AbilityToolsProps) {
  const [isOpened, setIsOpened] = useState(false);
  const isOn = state.isOn || isOpened;
  const setIds = (toolIds: string[]) => updateConfig((current) => ({ ...current, toolIds }));
  const error = errorFor("config.toolIds");

  return (
    <SettingRow
      icon={<Icon icon={WrenchIcon} size="sm" />}
      title="Custom tools"
      description={!state.isOn && isOpened ? "Choose which tools it may use." : state.line}
      control={
        <Switch
          label="Custom tools"
          labelHidden
          checked={isOn}
          onChange={(event) => {
            setIsOpened(event.target.checked);
            if (!event.target.checked) setIds([]);
          }}
        />
      }
    >
      {!isOn ? null : tools.length === 0 ? (
        <Text size="sm" tone="muted">
          No custom tools in this workspace.{" "}
          <TextLink as={Link} href="/tools/custom/new" tone="accent">
            Create a tool
          </TextLink>
        </Text>
      ) : (
        <Stack gap="sm">
          {tools.map((tool) => (
            <Checkbox
              key={tool.id}
              checked={config.toolIds.includes(tool.id)}
              onChange={(event) => setIds(toggled(config.toolIds, tool.id, event.target.checked))}
              label={
                <Stack gap="xs">
                  <Row gap="sm" align="center">
                    <Text as="span" size="sm" weight="medium" mono>
                      {tool.name}
                    </Text>
                    <Badge size="sm" tone="neutral">
                      {tool.kind}
                    </Badge>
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
          <Row>
            <TextLink as={Link} href="/tools/custom/new" tone="accent">
              Create another tool
            </TextLink>
          </Row>
        </Stack>
      )}
      {error === undefined ? null : (
        <HelpText tone="error" role="alert">
          {error}
        </HelpText>
      )}
    </SettingRow>
  );
}
