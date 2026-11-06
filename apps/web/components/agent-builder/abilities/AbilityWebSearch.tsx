"use client";

import Link from "next/link";
import { GlobalIcon } from "@hugeicons/core-free-icons";
import { Icon, SettingRow, Switch, TextLink } from "@voxai/ui";
import type { AbilityProps } from "./ability-props";

/**
 * Looking things up on the web during a call. It is on only where a search provider is
 * connected, so a switch that could do nothing is not offered. One already on without a
 * provider stays switchable, so it can be turned off.
 */

export type AbilityWebSearchProps = AbilityProps & {
  /** The connected search provider's name, or null when none is. */
  searchProviderName: string | null;
};

export function AbilityWebSearch({
  config,
  updateConfig,
  state,
  searchProviderName,
}: AbilityWebSearchProps) {
  const isUnavailable = searchProviderName === null && !config.webSearch;

  return (
    <SettingRow
      icon={<Icon icon={GlobalIcon} size="sm" />}
      title="Web search"
      description={state.line}
      note={
        searchProviderName === null ? (
          <>
            {config.webSearch
              ? "Connect a search provider to let it work. "
              : "Connect a search provider to turn this on. "}
            <TextLink as={Link} href="/connections" tone="accent">
              Connect Exa
            </TextLink>
          </>
        ) : (
          "Each search adds a second or two, and the agent says it is checking first."
        )
      }
      control={
        <Switch
          label="Web search"
          labelHidden
          checked={config.webSearch}
          disabled={isUnavailable}
          onChange={(event) =>
            updateConfig((current) => ({ ...current, webSearch: event.target.checked }))
          }
        />
      }
    />
  );
}
