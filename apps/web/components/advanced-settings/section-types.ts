import type { AgentConfig } from "@voxai/core";
import type { AdvancedPath } from "../../lib/advanced-settings";

/**
 * What a section of the Advanced settings sheet is given, and what one setting's control
 * is given in turn.
 *
 * The sheet is stateless about the config: the editor owns the draft, a control builds the
 * whole next config from a patch of the current one, and `onChange` hands it back.
 */

export type AdvancedSectionProps = {
  config: AgentConfig;
  /** Replaces the whole config. */
  onChange: (next: AgentConfig) => void;
  /** The error for a full dotted path from `config`, such as `config.llm.temperature`. */
  errorFor: (path: string) => string | undefined;
  /**
   * The paths to show, while a search narrows the list. `null` shows every setting,
   * with the ones that depend on a switch hidden until it is on.
   */
  visible: ReadonlySet<string> | null;
};

/** The parts of the config a control edits by patching one key of it. */
export type PatchableKey = "transcriber" | "llm" | "synthesizer" | "conversation";

export type ControlContext = {
  config: AgentConfig;
  /**
   * The setting's name as the registry lists it. The control shows this, so what a search
   * matches and what the control says it is cannot drift apart.
   */
  label: string;
  /** The error for this setting's own path. */
  error: string | undefined;
  /** For a field inside the setting, such as `config.guardrails.callStartHour`. */
  errorFor: (path: string) => string | undefined;
  patch: <K extends PatchableKey>(key: K, patch: Partial<AgentConfig[K]>) => void;
  onChange: (next: AgentConfig) => void;
  /**
   * Whether the switch this setting depends on is off, so the setting is on screen only
   * because a search named it. The control says so rather than looking live.
   */
  inactive: boolean;
};

/** One setting's control, and what the sheet needs to know to list it. */
export type Control = {
  render: (context: ControlContext) => React.ReactNode;
  /** The default as the control shows it, for the line that offers to put it back. */
  defaultText: (baseline: AgentConfig) => string;
  /**
   * Other settings that go back with this one, because the control sets them together: the
   * end-of-turn switch sets a threshold and a timeout, so resetting one resets both.
   */
  alsoReset?: readonly AdvancedPath[];
  /** The switch this setting hangs off. While it is off the setting stays out of the list. */
  requires?: (config: AgentConfig) => boolean;
};

/**
 * `config` with one part patched. The generic key keeps the patch honest: it has to be a
 * piece of the part it names.
 */
export function withPatch<K extends PatchableKey>(
  config: AgentConfig,
  key: K,
  patch: Partial<AgentConfig[K]>,
): AgentConfig {
  return { ...config, [key]: { ...config[key], ...patch } };
}
