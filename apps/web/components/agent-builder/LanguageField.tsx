"use client";

import { Field, HelpText, Select, Stack } from "@voxai/ui";
import { AGENT_LANGUAGES, isListedLanguage, languageLabel } from "../../lib/agent-languages";

/**
 * The agent's language, chosen by name.
 *
 * Choosing one sets both the agent's language and the transcriber's, through
 * `withAgentLanguage`. A tag set elsewhere that the list does not hold is kept and shown
 * as it is, so opening an agent never silently changes its language.
 */

export type LanguageFieldProps = {
  /** The agent's own language, `config.primaryLanguage`. */
  value: string;
  /** The transcriber's language, so a mismatch set on its tab can be pointed out. */
  transcriberLanguage: string | undefined;
  onChange: (tag: string) => void;
  error: string | undefined;
};

export function LanguageField({ value, transcriberLanguage, onChange, error }: LanguageFieldProps) {
  const listsValue = isListedLanguage(value);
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
          <Select {...control} value={value} onChange={(event) => onChange(event.target.value)}>
            {listsValue ? null : <option value={value}>{value}</option>}
            {AGENT_LANGUAGES.map((language) => (
              <option key={language.tag} value={language.tag}>
                {language.label}
              </option>
            ))}
          </Select>
          {transcriberDiffers ? (
            <HelpText>
              The transcriber is set to listen for {languageLabel(transcriberLanguage)} on its own
              tab. Choosing a language here sets both.
            </HelpText>
          ) : null}
        </Stack>
      )}
    </Field>
  );
}
