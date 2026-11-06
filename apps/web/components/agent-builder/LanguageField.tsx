"use client";

import { useState } from "react";
import { Field, HelpText, Input, Select, Stack } from "@voxai/ui";
import { AGENT_LANGUAGES, isListedLanguage, languageLabel } from "../../lib/agent-languages";

/**
 * The agent's language, chosen by name.
 *
 * Choosing one sets both the agent's language and the transcriber's, through
 * `withAgentLanguage`. A tag set elsewhere that the list does not hold is kept and shown
 * as it is, so opening an agent never silently changes its language.
 *
 * "Another language" is for a tag the list does not name, such as `sw-KE`. It opens a
 * field for the BCP 47 tag, because the providers accept far more than a dropdown can
 * sensibly list and a person who needs one knows its tag.
 */

/** The select's value for the custom entry, which no real tag can equal. */
const CUSTOM = "custom";

export type LanguageFieldProps = {
  /** The agent's own language, `config.primaryLanguage`. */
  value: string;
  /** The transcriber's language, so a mismatch set in Advanced settings can be pointed out. */
  transcriberLanguage: string | undefined;
  onChange: (tag: string) => void;
  error: string | undefined;
};

export function LanguageField({ value, transcriberLanguage, onChange, error }: LanguageFieldProps) {
  // Open from the start when the stored tag is not one the list names.
  const [isCustom, setCustom] = useState(() => !isListedLanguage(value));
  // Unset means the transcriber detects the language itself, which is not a mismatch.
  const transcriberDiffers = transcriberLanguage !== undefined && transcriberLanguage !== value;

  return (
    <Field
      label="Language"
      hint="What the agent speaks, and what it listens for. Callers who use another language are answered in theirs."
      required
      error={error}
    >
      {(control) => (
        <Stack gap="xs">
          <Select
            {...control}
            value={isCustom ? CUSTOM : value}
            onChange={(event) => {
              if (event.target.value === CUSTOM) {
                setCustom(true);
                return;
              }
              setCustom(false);
              onChange(event.target.value);
            }}
          >
            {AGENT_LANGUAGES.map((language) => (
              <option key={language.tag} value={language.tag}>
                {language.label}
              </option>
            ))}
            <option value={CUSTOM}>Another language…</option>
          </Select>
          {isCustom ? (
            <Input
              aria-label="Language tag"
              placeholder="sw-KE"
              value={value}
              onChange={(event) => onChange(event.target.value.trim())}
            />
          ) : null}
          {transcriberDiffers ? (
            <HelpText>
              The transcriber is set to listen for {languageLabel(transcriberLanguage)} in Advanced
              settings. Choosing a language here sets both.
            </HelpText>
          ) : null}
        </Stack>
      )}
    </Field>
  );
}
