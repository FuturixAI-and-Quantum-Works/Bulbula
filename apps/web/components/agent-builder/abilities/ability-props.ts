import type { AgentConfig } from "@voxai/core";
import type { AbilityLine } from "../ability-lines";
import type { ConfigUpdate } from "../use-agent-draft";

/** What every row of the Abilities card is given. */
export type AbilityProps = {
  config: AgentConfig;
  updateConfig: ConfigUpdate;
  /** The error for a full dotted path, such as `config.toolIds`. */
  errorFor: (path: string) => string | undefined;
  /** What the row says about itself, and whether the config has it on. */
  state: AbilityLine;
};

/** Adds or removes an id, preserving the rest. */
export function toggled(ids: readonly string[], id: string, isOn: boolean): string[] {
  return isOn ? [...ids, id] : ids.filter((entry) => entry !== id);
}
