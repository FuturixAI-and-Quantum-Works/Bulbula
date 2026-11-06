"use client";

import { Search01Icon } from "@hugeicons/core-free-icons";
import { Icon, Input, Row, SegmentedControl, Select } from "@voxai/ui";
import {
  ALL_LANGUAGES,
  type GenderFilter,
  type LanguageOption,
  type VoiceFilter,
} from "./voice-text";

/**
 * Narrowing the library's list: a search, a language and a gender.
 *
 * The language choices are the languages the open provider's voices actually speak, not a
 * fixed list, so every option keeps at least one voice.
 */

const GENDER_OPTIONS = [
  { value: "any", label: "Any" },
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
] as const satisfies readonly { value: GenderFilter; label: string }[];

export type VoiceFiltersProps = {
  filter: VoiceFilter;
  onChange: (filter: VoiceFilter) => void;
  languages: readonly LanguageOption[];
};

export function VoiceFilters({ filter, onChange, languages }: VoiceFiltersProps) {
  return (
    <Row gap="md">
      <Input
        type="search"
        aria-label="Search voices"
        placeholder="Search voices"
        autoComplete="off"
        startAdornment={<Icon icon={Search01Icon} size="sm" />}
        value={filter.query}
        onChange={(event) => onChange({ ...filter, query: event.target.value })}
        wrapperClassName="flex-1 basis-60"
      />
      <Select
        aria-label="Language"
        value={filter.language}
        onChange={(event) => onChange({ ...filter, language: event.target.value })}
        wrapperClassName="w-44"
      >
        <option value={ALL_LANGUAGES}>All languages</option>
        {languages.map((language) => (
          <option key={language.value} value={language.value}>
            {language.label}
          </option>
        ))}
      </Select>
      <SegmentedControl
        label="Gender"
        options={GENDER_OPTIONS}
        value={filter.gender}
        onChange={(gender) => onChange({ ...filter, gender })}
      />
    </Row>
  );
}
