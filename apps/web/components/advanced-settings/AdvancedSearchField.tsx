"use client";

import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Input } from "@voxai/ui";

/**
 * "Find a setting": the search box pinned under the sheet's title.
 *
 * A search input labelled for assistive technology, since its placeholder disappears on
 * typing and is not a name. The clear button appears only once there is something to
 * clear, and sits inside the box so it does not move the field.
 */

export type AdvancedSearchFieldProps = {
  value: string;
  onChange: (next: string) => void;
};

export function AdvancedSearchField({ value, onChange }: AdvancedSearchFieldProps) {
  return (
    <Input
      // A text input with the search role rather than `type="search"`: the browser's own
      // clear button on that type would sit beside ours and do the same thing twice.
      role="searchbox"
      enterKeyHint="search"
      aria-label="Find a setting"
      placeholder="Find a setting"
      autoComplete="off"
      spellCheck={false}
      startAdornment={<Icon icon={Search01Icon} size="sm" />}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      endAction={
        value === "" ? undefined : (
          <IconButton
            label="Clear search"
            icon={<Icon icon={Cancel01Icon} size="xs" />}
            size="sm"
            variant="ghost"
            onClick={() => onChange("")}
          />
        )
      }
    />
  );
}
