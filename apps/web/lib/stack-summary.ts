import { providerLabel, slotStatus, STACK_KINDS, STACK_LAYER_COPY } from "./stack-layers";
import type { StackSlots } from "./stack-presets";

/**
 * The stack in one line, for the row that stands in for the whole stack card: who an agent
 * hears, thinks and speaks with, and the first thing that would stop a call.
 *
 * One provider for all three layers is the common case, and it reads as a single name
 * rather than the same name three times. Pure, so the wording is testable without a browser.
 */

export type StackSummary = {
  /** Who does each job, in a sentence. */
  readonly line: string;
  /** The first layer that cannot run a call as chosen, or null when all three can. */
  readonly problem: string | null;
};

const JOBS = { stt: "listening", llm: "thinking", tts: "speaking" } as const;

export function summarizeStack(
  stack: StackSlots,
  connectedProviders: readonly string[],
): StackSummary {
  const names = STACK_KINDS.map((kind) =>
    stack[kind].provider === "" ? null : providerLabel(kind, stack[kind].provider),
  );

  const [first] = names;
  const isOneProvider = first !== null && first !== undefined && names.every((name) => name === first);
  const line = isOneProvider
    ? `${first} for ${JOBS.stt}, ${JOBS.llm} and ${JOBS.tts}`
    : STACK_KINDS.map(
        (kind, index) =>
          `${STACK_LAYER_COPY[kind].role} with ${names[index] ?? "nothing yet"}`,
      ).join(" · ");

  let problem: string | null = null;
  for (const [index, kind] of STACK_KINDS.entries()) {
    const name = names[index] ?? null;
    if (name === null) {
      problem = `Choose a ${STACK_LAYER_COPY[kind].noun.toLowerCase()} provider.`;
      break;
    }
    const status = slotStatus(kind, stack[kind], connectedProviders);
    if (status === "not-connected") {
      problem = `${name} is not connected.`;
      break;
    }
    if (status === "unavailable") {
      problem = `${name} cannot run calls yet. Choose another ${STACK_LAYER_COPY[kind].noun.toLowerCase()} provider.`;
      break;
    }
  }

  return { line, problem };
}
