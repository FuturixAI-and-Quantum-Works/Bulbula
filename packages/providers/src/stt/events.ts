import type { TranscriptEvent } from "../types";

/**
 * Builders for the transcript events that carry optional fields.
 *
 * They exist so an absent confidence or language stays an absent property rather
 * than an explicit `undefined`, which `exactOptionalPropertyTypes` treats as a
 * different type. Each parameter is explicitly nullable rather than optional, so a
 * caller passes a provider's value straight through without spreading it
 * conditionally at every emit site.
 *
 * Shared by the AssemblyAI, ElevenLabs Scribe and OpenAI transcribers. Deepgram and
 * Gemini predate this module and keep their own copies.
 */

type FinalEvent = Extract<TranscriptEvent, { type: "final" }>;
type PartialEvent = Extract<TranscriptEvent, { type: "partial" }>;
type TurnEndEvent = Extract<TranscriptEvent, { type: "turn_end" }>;

type FinalEventDraft = { -readonly [Key in keyof FinalEvent]: FinalEvent[Key] };
type PartialEventDraft = { -readonly [Key in keyof PartialEvent]: PartialEvent[Key] };
type TurnEndEventDraft = { -readonly [Key in keyof TurnEndEvent]: TurnEndEvent[Key] };

export function finalEvent(params: {
  readonly text: string;
  readonly timestampMs: number;
  readonly audioDurationMs: number;
  readonly confidence: number | undefined;
  readonly language: string | undefined;
}): FinalEvent {
  const event: FinalEventDraft = {
    type: "final",
    text: params.text,
    timestampMs: params.timestampMs,
    audioDurationMs: params.audioDurationMs,
  };
  if (params.confidence !== undefined) event.confidence = params.confidence;
  if (params.language !== undefined) event.language = params.language;
  return event;
}

export function partialEvent(params: {
  readonly text: string;
  readonly timestampMs: number;
  readonly confidence: number | undefined;
}): PartialEvent {
  const event: PartialEventDraft = {
    type: "partial",
    text: params.text,
    timestampMs: params.timestampMs,
  };
  if (params.confidence !== undefined) event.confidence = params.confidence;
  return event;
}

export function turnEndEvent(timestampMs: number, confidence: number | undefined): TurnEndEvent {
  const event: TurnEndEventDraft = { type: "turn_end", timestampMs };
  if (confidence !== undefined) event.confidence = confidence;
  return event;
}

/**
 * The primary subtag of a BCP 47 tag, lowercased: `en-US` becomes `en`.
 *
 * AssemblyAI, ElevenLabs and OpenAI all take ISO 639 codes rather than full tags,
 * and reject or silently ignore a region suffix.
 */
export function primaryLanguage(tag: string): string {
  return (tag.split("-")[0] ?? tag).toLowerCase();
}
