import { findProvider, isRunnable, type AgentConfig, type ProviderKind } from "@voxai/core";

/**
 * What stands between an agent and a call that works.
 *
 * Computed from facts the app already holds, never from a hand-kept flag: the saved
 * configuration, the workspace's connected providers, and the numbers bound to the
 * agent. Each blocker names one thing and says where it is fixed, so the list can
 * say "No voice set" with a link instead of leaving the user to find out at call time.
 *
 * Pure on purpose. The page loads the inputs and this decides, which keeps every rule
 * testable without a database.
 *
 * Builds on callability rather than replacing it. Whether the engine will start a call
 * at all (not archived, saved at least once) is `agentCallability` in `@voxai/core`,
 * which the engine and the campaign controls share. The blockers here are the extra
 * checks a call needs to actually work: a voice, a prompt, connected providers, a number.
 */

export type Blocker = {
  /** Stable, for a React key and for tests. */
  id: string;
  /** What is wrong, as a short sentence with no trailing full stop. */
  message: string;
  /** The link's own text: a verb, since the message already names the problem. */
  fixLabel: string;
  href: string;
};

/** A provider credential the workspace has stored, reduced to what readiness needs. */
export type Connection = {
  kind: string;
  provider: string;
  /** Set when the last test against the provider failed. */
  lastErrorMessage: string | null;
};

export type ReadinessInput = {
  agentId: string;
  /** The live version, or null for a draft that has never been saved. */
  saved: { config: AgentConfig; systemPrompt: string } | null;
  connections: readonly Connection[];
  /** Whether at least one number answers as this agent. */
  hasNumber: boolean;
};

const PROVIDERS_HREF = "/settings/providers";
const NUMBERS_HREF = "/numbers";

/** The order a call uses the layers in, and the noun each is known by on screen. */
const KINDS = [
  { kind: "stt", noun: "transcription" },
  { kind: "llm", noun: "model" },
  { kind: "tts", noun: "speech" },
  { kind: "telephony", noun: "telephony" },
] as const satisfies readonly { kind: ProviderKind; noun: string }[];

/** "a", "a and b", "a, b and c". */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

export function agentBlockers(input: ReadinessInput): readonly Blocker[] {
  const builderHref = `/agents/${input.agentId}`;
  const blockers: Blocker[] = [];
  // By provider id alone. A credential is stored once per provider, so the key for
  // OpenAI serves both its transcription and its model; the row's own `kind` records
  // only the group it was connected from and says nothing about what it can be used for.
  const findConnection = (provider: string): Connection | undefined =>
    input.connections.find((connection) => connection.provider === provider);

  if (input.saved === null) {
    // A draft has no configuration to inspect: the builder opens on defaults with no
    // voice and an empty prompt. Saying so as one blocker beats three that are all
    // fixed by the same first save.
    blockers.push({
      id: "unsaved",
      message: "No voice or prompt saved yet",
      fixLabel: "Open builder",
      href: builderHref,
    });

    // A draft has chosen no providers yet, so what is knowable is whether the
    // workspace has any provider of each kind to choose from.
    const missing = KINDS.filter(
      ({ kind }) => !input.connections.some((connection) => isRunnable(kind, connection.provider)),
    );
    if (missing.length > 0) {
      blockers.push({
        id: "providers",
        message: `No ${joinWords(missing.map(({ noun }) => noun))} provider connected`,
        fixLabel: "Connect",
        href: PROVIDERS_HREF,
      });
    }

    if (!input.hasNumber) {
      blockers.push({
        id: "number",
        message: "No number attached",
        fixLabel: "Attach a number",
        href: NUMBERS_HREF,
      });
    }
    return blockers;
  }

  const { config, systemPrompt } = input.saved;

  if (config.synthesizer.voiceId.trim() === "") {
    blockers.push({
      id: "voice",
      message: "No voice set",
      fixLabel: "Choose a voice",
      href: builderHref,
    });
  }
  if (systemPrompt.trim() === "") {
    blockers.push({
      id: "prompt",
      message: "No prompt written",
      fixLabel: "Write one",
      href: builderHref,
    });
  }

  const chosen = [
    { kind: "stt", provider: config.transcriber.provider },
    { kind: "llm", provider: config.llm.provider },
    { kind: "tts", provider: config.synthesizer.provider },
    { kind: "telephony", provider: config.telephonyProvider },
  ] as const satisfies readonly { kind: ProviderKind; provider: string }[];

  const unsupported: string[] = [];
  const notConnected: string[] = [];
  const failedCheck: string[] = [];

  for (const { kind, provider } of chosen) {
    const name = findProvider(kind, provider)?.name ?? provider;
    if (!isRunnable(kind, provider)) {
      unsupported.push(name);
      continue;
    }
    // The browser leg has no credential, so there is nothing to connect.
    if (findProvider(kind, provider)?.credentials.length === 0) continue;

    const connection = findConnection(provider);
    if (connection === undefined) {
      notConnected.push(name);
    } else if (connection.lastErrorMessage !== null) {
      failedCheck.push(name);
    }
  }

  if (unsupported.length > 0) {
    const names = unique(unsupported);
    blockers.push({
      id: "unsupported",
      message: `${joinWords(names)} cannot run calls yet`,
      fixLabel: "Change provider",
      href: builderHref,
    });
  }
  if (notConnected.length > 0) {
    const names = unique(notConnected);
    blockers.push({
      id: "not-connected",
      message: `${joinWords(names)} ${names.length === 1 ? "is" : "are"} not connected`,
      fixLabel: "Connect",
      href: PROVIDERS_HREF,
    });
  }
  if (failedCheck.length > 0) {
    const names = unique(failedCheck);
    blockers.push({
      id: "failed-check",
      message: `The ${joinWords(names)} ${names.length === 1 ? "key" : "keys"} failed the last check`,
      fixLabel: "Review",
      href: PROVIDERS_HREF,
    });
  }

  // No number blocker for a saved agent: one that only places outbound calls is
  // complete without an inbound number.
  return blockers;
}
