"use client";

import { findProvider, type TranscriberConfig } from "@voxai/core";
import {
  Field,
  Fieldset,
  HelpText,
  Input,
  SegmentStrip,
  Slider,
  Stack,
  Switch,
  TagInput,
} from "@voxai/ui";
import { formatFraction, guided, TRANSCRIBER_GUIDANCE } from "../../lib/agent-guidance";
import type { SectionProps } from "./draft";

/**
 * Speech-to-text: what the agent hears, and when it decides you have finished.
 *
 * The endpointing control is the reason this tab is laid out the way it is. It is
 * the single most consequential number in the whole configuration — the schema says
 * so — and a bare numeric input showing `200` is unusable for anyone who has not
 * tuned a voice agent before. So it gets a slider with the tested range marked in
 * its help text, and a warning that appears when the value leaves the band that
 * works.
 */

export type TranscriberTabProps = SectionProps<TranscriberConfig> & {
  /**
   * The mid-sentence pause allowance, from the conversation settings. It is not a
   * transcriber setting, but it is added to endpointing before the agent replies, and the
   * timeline above the sliders is only honest if it counts both.
   */
  pauseAllowanceMs: number;
};

/** Milliseconds as seconds to one decimal place, such as "0.5 s". */
function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/**
 * The band that sounds natural, from the schema's own note: below ~150ms normal
 * mid-sentence pauses start triggering responses, and past 400ms the delay is
 * audible as hesitation.
 */
const ENDPOINTING_MIN_NATURAL = 150;
const ENDPOINTING_MAX_NATURAL = 400;

export function TranscriberTab({
  value,
  onChange,
  errorFor,
  pauseAllowanceMs,
}: TranscriberTabProps) {
  const provider = findProvider("stt", value.provider);

  /**
   * Whether this provider can detect the spoken language itself, which is what
   * decides whether the language field is optional guidance or a requirement.
   */
  const detectsLanguage =
    provider !== undefined && "autoDetectLanguage" in provider && provider.autoDetectLanguage;

  return (
    <Stack gap="xl">
      {/* The provider and model are chosen in `ProviderStack`, at the top of the section. */}
      <Fieldset legend="Speech recognition language" legendHidden>
        <Field
          {...guided(
            TRANSCRIBER_GUIDANCE.language,
            detectsLanguage
              ? undefined
              : "This provider cannot detect language itself, so it needs one.",
          )}
          error={errorFor("language")}
        >
          {(control) => (
            <Input
              {...control}
              placeholder="en-US"
              value={value.language ?? ""}
              onChange={(event) => {
                const next = event.target.value.trim();
                // Cleared to undefined rather than an empty string: the schema's
                // field is optional and an empty string fails its BCP 47 pattern,
                // so a user who clears the field would otherwise be unable to save.
                onChange(next === "" ? { language: undefined } : { language: next });
              }}
            />
          )}
        </Field>

        <Field
          {...guided(
            TRANSCRIBER_GUIDANCE.languageHints,
            detectsLanguage
              ? undefined
              : "This provider cannot switch language mid-stream, so these have no effect on it.",
          )}
          error={errorFor("languageHints")}
        >
          {(control) => (
            <TagInput
              {...control}
              value={value.languageHints}
              onChange={(next) => onChange({ languageHints: [...next] })}
              placeholder="hi-IN"
              maxTags={10}
              itemNoun="language tag"
              // Rejected here rather than at save time, so a mistyped tag is caught
              // where it was typed instead of as a form-level error on another tab.
              normalize={(raw) => (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(raw) ? raw : null)}
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Recognition"
        legendHidden
        hint="Bias the transcriber toward the words this agent actually hears."
      >
        <Field {...guided(TRANSCRIBER_GUIDANCE.keywords)} error={errorFor("keywords")}>
          {(control) => (
            <TagInput
              {...control}
              value={value.keywords}
              onChange={(next) => onChange({ keywords: [...next] })}
              placeholder="Add a word or phrase"
              maxTags={100}
              maxTagLength={80}
              itemNoun="keyword"
            />
          )}
        </Field>

        {/*
          A `Switch` rather than a `Field` wrapping one: the switch's own row is its
          label, so a `Field` would render a second `<label htmlFor>` for the same
          input and it would be announced twice. Its `hint` prop carries the guidance
          through `aria-describedby` instead.
        */}
        <Switch
          {...guided(TRANSCRIBER_GUIDANCE.noiseReduction)}
          labelFirst
          checked={value.noiseReduction}
          onChange={(event) => onChange({ noiseReduction: event.target.checked })}
        />
      </Fieldset>

      <Fieldset
        variant="group"
        legend="Turn taking"
        hint="When the agent decides the caller has finished; wrong values talk over people or lag."
      >
        <Stack gap="xs">
          <SegmentStrip
            label={`After the caller stops, the agent waits ${value.endpointingMs} milliseconds for endpointing and ${pauseAllowanceMs} milliseconds for a mid-sentence pause, then starts replying, about ${formatSeconds(value.endpointingMs + pauseAllowanceMs)} after the caller stopped`}
            segments={[
              { label: "Caller speaks", detail: "until stop", tone: "caller" },
              { label: "Endpointing", detail: `${value.endpointingMs} ms`, tone: "wait" },
              { label: "Pause allowance", detail: `${pauseAllowanceMs} ms`, tone: "allow" },
              {
                label: "Agent replies",
                detail: `about ${formatSeconds(value.endpointingMs + pauseAllowanceMs)} later`,
                tone: "agent",
              },
            ]}
          />
          <HelpText>
            Schematic, not to scale. Model and voice time come after this. The pause allowance is
            set under Conversation.
          </HelpText>
        </Stack>

        <Field {...guided(TRANSCRIBER_GUIDANCE.endpointingMs)} error={errorFor("endpointingMs")}>
          {(control) => (
            <Stack gap="xs">
              <Slider
                {...control}
                min={50}
                max={2000}
                step={10}
                value={value.endpointingMs}
                onChange={(next) => onChange({ endpointingMs: next })}
                unit="ms"
              />
              {/*
                A warning rather than an error, because both ends of this range are
                legal values the schema accepts and occasionally the right choice.
                What the user needs is to know they have left the band that sounds
                natural, and why.
              */}
              {value.endpointingMs < ENDPOINTING_MIN_NATURAL ? (
                <HelpText tone="error">
                  Below {ENDPOINTING_MIN_NATURAL}ms the agent will cut people off mid-breath.
                </HelpText>
              ) : null}
              {value.endpointingMs > ENDPOINTING_MAX_NATURAL ? (
                <HelpText tone="error">
                  Above {ENDPOINTING_MAX_NATURAL}ms the pause before each reply is audible as
                  hesitation.
                </HelpText>
              ) : null}
            </Stack>
          )}
        </Field>

        <Field {...guided(TRANSCRIBER_GUIDANCE.vadThreshold)} error={errorFor("vadThreshold")}>
          {(control) => (
            <Slider
              {...control}
              min={0}
              max={1}
              step={0.05}
              value={value.vadThreshold}
              onChange={(next) => onChange({ vadThreshold: next })}
              formatValue={formatFraction}
            />
          )}
        </Field>

        <Field
          {...guided(TRANSCRIBER_GUIDANCE.vadPrefixPaddingMs)}
          error={errorFor("vadPrefixPaddingMs")}
        >
          {(control) => (
            <Slider
              {...control}
              min={0}
              max={1000}
              step={10}
              value={value.vadPrefixPaddingMs}
              onChange={(next) => onChange({ vadPrefixPaddingMs: next })}
              unit="ms"
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        variant="group"
        legend="Provider end-of-turn detection"
        hint="Let the provider judge whether a sentence sounds finished, if its model supports it."
      >
        <Switch
          label="Use the provider's end-of-turn model"
          hint="Replaces the fixed silence timer with the provider's own judgement."
          why="Some providers score whether a sentence sounds finished, which is better than any fixed silence timer. Leave this off unless the model above supports it."
          labelFirst
          checked={value.endOfTurnThreshold !== undefined}
          onChange={(event) =>
            onChange(
              event.target.checked
                ? // 0.7 rather than the middle of the range: a threshold low enough
                  // to fire on an unfinished sentence defeats the point of asking
                  // the model at all. The timeout is set with it, since the schema
                  // pairs them and a threshold with no ceiling can stall a call.
                  { endOfTurnThreshold: 0.7, endOfTurnTimeoutMs: 1500 }
                : { endOfTurnThreshold: undefined, endOfTurnTimeoutMs: undefined },
            )
          }
        />

        {value.endOfTurnThreshold === undefined ? null : (
          <Field
            {...guided(TRANSCRIBER_GUIDANCE.endOfTurnThreshold)}
            error={errorFor("endOfTurnThreshold")}
          >
            {(control) => (
              <Slider
                {...control}
                min={0}
                max={1}
                step={0.05}
                value={value.endOfTurnThreshold ?? 0.7}
                onChange={(next) => onChange({ endOfTurnThreshold: next })}
                formatValue={formatFraction}
              />
            )}
          </Field>
        )}

        {value.endOfTurnThreshold === undefined ? null : (
          <Field
            {...guided(TRANSCRIBER_GUIDANCE.endOfTurnTimeoutMs)}
            error={errorFor("endOfTurnTimeoutMs")}
          >
            {(control) => (
              <Slider
                {...control}
                min={100}
                max={5000}
                step={50}
                value={value.endOfTurnTimeoutMs ?? 1500}
                onChange={(next) => onChange({ endOfTurnTimeoutMs: next })}
                unit="ms"
              />
            )}
          </Field>
        )}
      </Fieldset>
    </Stack>
  );
}
