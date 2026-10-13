"use client";

import { findProvider, type TranscriberConfig } from "@voxai/core";
import { Field, Fieldset, HelpText, Input, Slider, Stack, Switch, TagInput } from "@voxai/ui";
import { formatFraction, formatMs, TRANSCRIBER_GUIDANCE } from "../../lib/agent-guidance";
import type { SectionProps } from "./draft";
import { ProviderModelFields } from "./ProviderModelFields";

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

export type TranscriberTabProps = SectionProps<TranscriberConfig>;

/**
 * The band that sounds natural, from the schema's own note: below ~150ms normal
 * mid-sentence pauses start triggering responses, and past 400ms the delay is
 * audible as hesitation.
 */
const ENDPOINTING_MIN_NATURAL = 150;
const ENDPOINTING_MAX_NATURAL = 400;

export function TranscriberTab({ value, onChange, errorFor }: TranscriberTabProps) {
  const provider = findProvider("stt", value.provider);

  /**
   * Whether this provider can detect the spoken language itself, which is what
   * decides whether the language field is optional guidance or a requirement.
   */
  const detectsLanguage =
    provider !== undefined && "autoDetectLanguage" in provider && provider.autoDetectLanguage;

  return (
    <Stack gap="xxl">
      <Fieldset
        legend="Provider"
        hint="Which service transcribes the caller, and which of its models to use."
      >
        <ProviderModelFields
          kind="stt"
          provider={value.provider}
          model={value.model}
          onChange={(next) => onChange(next)}
          providerLabel={TRANSCRIBER_GUIDANCE.provider.label}
          providerHint={TRANSCRIBER_GUIDANCE.provider.hint}
          modelLabel={TRANSCRIBER_GUIDANCE.model.label}
          modelHint={TRANSCRIBER_GUIDANCE.model.hint}
          providerError={errorFor("provider")}
          modelError={errorFor("model")}
        />
      </Fieldset>

      <Fieldset
        legend="Language"
        hint="Region matters as much as language: the acoustic model for en-IN is not the one for en-US."
      >
        <Field
          label={TRANSCRIBER_GUIDANCE.language.label}
          hint={
            detectsLanguage
              ? TRANSCRIBER_GUIDANCE.language.hint
              : `${TRANSCRIBER_GUIDANCE.language.hint} This provider cannot detect language itself, so it needs one.`
          }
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
          label={TRANSCRIBER_GUIDANCE.languageHints.label}
          hint={
            detectsLanguage
              ? TRANSCRIBER_GUIDANCE.languageHints.hint
              : "This provider cannot switch language mid-stream, so these have no effect on it."
          }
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
        hint="Bias the transcriber toward the words this agent actually hears."
      >
        <Field
          label={TRANSCRIBER_GUIDANCE.keywords.label}
          hint={TRANSCRIBER_GUIDANCE.keywords.hint}
          error={errorFor("keywords")}
        >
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
          label={TRANSCRIBER_GUIDANCE.noiseReduction.label}
          hint={TRANSCRIBER_GUIDANCE.noiseReduction.hint}
          labelFirst
          checked={value.noiseReduction}
          onChange={(event) => onChange({ noiseReduction: event.target.checked })}
        />
      </Fieldset>

      <Fieldset
        legend="Turn taking"
        hint="When the agent decides the caller has finished speaking. The most consequential settings here: get them wrong and the agent either talks over people or feels slow."
      >
        <Field
          label={TRANSCRIBER_GUIDANCE.endpointingMs.label}
          hint={TRANSCRIBER_GUIDANCE.endpointingMs.hint}
          error={errorFor("endpointingMs")}
        >
          {(control) => (
            <Stack gap="xs">
              <Slider
                {...control}
                min={50}
                max={2000}
                step={10}
                value={value.endpointingMs}
                onChange={(next) => onChange({ endpointingMs: next })}
                formatValue={formatMs}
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

        <Field
          label={TRANSCRIBER_GUIDANCE.vadThreshold.label}
          hint={TRANSCRIBER_GUIDANCE.vadThreshold.hint}
          error={errorFor("vadThreshold")}
        >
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
          label={TRANSCRIBER_GUIDANCE.vadPrefixPaddingMs.label}
          hint={TRANSCRIBER_GUIDANCE.vadPrefixPaddingMs.hint}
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
              formatValue={formatMs}
            />
          )}
        </Field>
      </Fieldset>

      <Fieldset
        legend="Provider end-of-turn detection"
        hint="Some providers score whether a sentence sounds finished, which is better than any fixed silence timer. Leave these unset unless the model above supports it."
      >
        <Switch
          label="Use the provider's end-of-turn model"
          hint="Turning this on replaces the fixed silence timer above with the provider's own judgement of whether a sentence sounds finished."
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
            label={TRANSCRIBER_GUIDANCE.endOfTurnThreshold.label}
            hint={TRANSCRIBER_GUIDANCE.endOfTurnThreshold.hint}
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
            label={TRANSCRIBER_GUIDANCE.endOfTurnTimeoutMs.label}
            hint={TRANSCRIBER_GUIDANCE.endOfTurnTimeoutMs.hint}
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
                formatValue={formatMs}
              />
            )}
          </Field>
        )}
      </Fieldset>
    </Stack>
  );
}
