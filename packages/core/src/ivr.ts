import { z } from "zod";

/**
 * Keypad menus for inbound calls.
 *
 * A menu in front of an agent looks redundant, and sometimes is. It earns its
 * place in two cases: a caller who already knows they want billing should not
 * have to explain that to an agent first, and a number that fronts several
 * departments needs to route before any agent picks up.
 *
 * Kept deliberately shallow. Deep phone trees are the thing people hate about
 * calling companies, and the whole point of a voice agent is to replace them.
 */

export const ivrStepKinds = [
  /** Play a prompt and wait for a single digit. */
  "menu",
  /** Play a prompt and collect several digits, such as an account number. */
  "collect",
  /** Hand the call to an agent. Terminal. */
  "agent",
  /** Transfer to a phone number. Terminal. */
  "transfer",
  /** Say something and hang up. Terminal. */
  "hangup",
] as const;

export const ivrStepKindSchema = z.enum(ivrStepKinds);
export type IvrStepKind = z.infer<typeof ivrStepKindSchema>;

/** One key press and where it leads. */
export const ivrOptionSchema = z.object({
  /** A single digit, star, or hash. */
  key: z.string().regex(/^[0-9*#]$/, "One digit, * or #."),
  /** What this option is, read aloud as part of the prompt. */
  label: z.string().min(1).max(200),
  /** The step to go to. Must name a step in the same config. */
  nextStepId: z.string().min(1).max(100),
});

export type IvrOption = z.infer<typeof ivrOptionSchema>;

export const ivrStepSchema = z.object({
  id: z.string().min(1).max(100),
  kind: ivrStepKindSchema,
  /** Spoken when the step is reached. Synthesised by the agent's own voice. */
  prompt: z.string().max(1000).optional(),
  /** Options, for a `menu` step. */
  options: z.array(ivrOptionSchema).max(10).default([]),
  /** Digits to collect, for a `collect` step. */
  expectedDigits: z.number().int().min(1).max(30).optional(),
  /** The agent to hand to, for an `agent` step. */
  agentId: z.string().uuid().optional(),
  /** E.164 destination, for a `transfer` step. */
  transferTo: z.string().max(20).optional(),
  /**
   * How long to wait for input before repeating the prompt.
   *
   * Five seconds by default. Callers need a moment to find the keypad, and
   * repeating too soon talks over someone who is already pressing.
   */
  timeoutSec: z.number().int().min(2).max(30).default(5),
  /** Repeats before giving up and following `fallbackStepId`. */
  maxRetries: z.number().int().min(0).max(3).default(2),
  /**
   * Where an unrecognised press or a timeout goes. Falls through to handing the
   * call to the number's default agent when unset, which is the right default:
   * a caller who cannot work the menu should reach a person or an agent rather
   * than be hung up on.
   */
  fallbackStepId: z.string().min(1).max(100).optional(),
});

export type IvrStep = z.infer<typeof ivrStepSchema>;

export const ivrConfigSchema = z.object({
  /** Whether the menu runs at all. Off leaves the number going straight to its agent. */
  enabled: z.boolean().default(false),
  /** The step to start at. Must name a step in `steps`. */
  entryStepId: z.string().min(1).max(100),
  /**
   * Capped at 20 steps. Not a technical limit: a menu that needs more than twenty
   * steps is the phone tree a voice agent exists to replace.
   */
  steps: z.array(ivrStepSchema).min(1).max(20),
});

export type IvrConfig = z.infer<typeof ivrConfigSchema>;
