"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentConfig } from "@voxai/core";
import { Button, Drawer, EmptyState, SheetBody, VisuallyHidden } from "@voxai/ui";
import {
  ADVANCED_SECTIONS,
  filterAdvancedSections,
  resetAllAdvanced,
  sectionHasError,
  totalChangedCount,
  type AdvancedSectionId,
} from "../../lib/advanced-settings";
import { AdvancedSearchField } from "./AdvancedSearchField";
import { AdvancedSectionCard, sectionCardId } from "./AdvancedSectionCard";
import { AdvancedSettingsFooter } from "./AdvancedSettingsFooter";

/**
 * The agent editor's minor settings, in a sheet: about seventy knobs in six collapsible
 * sections, with a search to find one by what it does.
 *
 * It holds no config. The editor owns the draft, a control builds the whole next config
 * from a patch of the current one, and `onChange` hands it back. What the sheet does own is
 * the search text, which sections are open, and the question before "Reset all": all
 * interface state, none of it worth keeping once the sheet closes.
 *
 * Every section starts shut. A section opens for a field the last save refused, for
 * `focusSection`, and for a search that finds something in it, so a person is taken to what
 * they came for and nothing else is in the way.
 */

export type AdvancedSettingsSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: AgentConfig;
  /** Replaces the whole config. The sheet builds `next` from patches of `config`. */
  onChange: (next: AgentConfig) => void;
  /** The error for a full dotted path, such as `config.llm.temperature`. */
  errorFor: (path: string) => string | undefined;
  /** A section to open and bring into view, such as the one a refused save named. */
  focusSection?: AdvancedSectionId | undefined;
  /** What the search starts with each time the sheet opens. Empty by default. */
  initialQuery?: string | undefined;
};

const DESCRIPTION =
  "The defaults suit most agents. Change a setting only when you have a reason to.";

/** The sections a query finds, which a search opens so the match is in view. */
function sectionsFound(query: string): AdvancedSectionId[] {
  return query.trim() === "" ? [] : filterAdvancedSections(query).map((match) => match.section.id);
}

/** The sections that are open when the sheet opens: only those with a reason to be. */
function startingOpen(
  refused: readonly AdvancedSectionId[],
  query: string,
  focusSection: AdvancedSectionId | undefined,
): ReadonlySet<AdvancedSectionId> {
  return new Set([
    ...refused,
    ...sectionsFound(query),
    ...(focusSection === undefined ? [] : [focusSection]),
  ]);
}

export function AdvancedSettingsSheet({
  open,
  onOpenChange,
  config,
  onChange,
  errorFor,
  focusSection,
  initialQuery,
}: AdvancedSettingsSheetProps) {
  const refusedSections = ADVANCED_SECTIONS.filter((section) =>
    sectionHasError(section, errorFor),
  ).map((section) => section.id);
  // Where to take the person on opening: what they asked for, else the first refused field.
  const target = focusSection ?? refusedSections[0];

  const startingQuery = initialQuery ?? "";
  const [query, setQuery] = useState(startingQuery);
  const [openIds, setOpenIds] = useState(() =>
    startingOpen(refusedSections, startingQuery, focusSection),
  );

  // A fresh start each time the sheet opens, rather than whatever it was left at. Adjusted
  // during render instead of in an effect, so the first painted frame is already right.
  const [wasOpen, setWasOpen] = useState(open);
  // Where to take the person once, on opening. Held in state rather than read from the
  // props each render, so a refused field clearing while the sheet is open does not pull
  // focus back to a section they have since left.
  const [arrivalTarget, setArrivalTarget] = useState(open ? target : undefined);
  if (open !== wasOpen) {
    setWasOpen(open);
    setArrivalTarget(open ? target : undefined);
    if (open) {
      setQuery(startingQuery);
      setOpenIds(startingOpen(refusedSections, startingQuery, focusSection));
    }
  }

  useEffect(() => {
    if (arrivalTarget === undefined) return undefined;
    const frame = requestAnimationFrame(() => {
      const trigger = document.getElementById(`${sectionCardId(arrivalTarget)}-trigger`);
      trigger?.focus();
      trigger?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [arrivalTarget]);

  // Whatever had focus when the sheet opened, which is the button that opened it, so closing
  // puts focus back there instead of dropping it to the top of the page.
  const openedFrom = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      openedFrom.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
  }, [open]);

  function updateQuery(next: string) {
    setQuery(next);
    const found = sectionsFound(next);
    if (found.length > 0) setOpenIds(new Set([...openIds, ...found]));
  }

  function setSectionOpen(id: AdvancedSectionId, isOpen: boolean) {
    const next = new Set(openIds);
    if (isOpen) next.add(id);
    else next.delete(id);
    setOpenIds(next);
  }

  const matches = filterAdvancedSections(query);
  const isSearching = query.trim() !== "";

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="end"
      width="wide"
      title="Advanced settings"
      description={DESCRIPTION}
      restoreFocusTo={openedFrom}
      header={<AdvancedSearchField value={query} onChange={updateQuery} />}
    >
      <SheetBody>
        <VisuallyHidden as="div" role="status">
          {matches.length === 0
            ? "No settings match."
            : `${matches.length} ${matches.length === 1 ? "section" : "sections"} shown.`}
        </VisuallyHidden>

        {matches.length === 0 ? (
          <EmptyState
            compact
            title={`Nothing matches “${query.trim()}”`}
            description="Try one word, such as silence, voicemail or temperature."
            action={
              <Button variant="secondary" size="sm" onClick={() => updateQuery("")}>
                Clear search
              </Button>
            }
          />
        ) : (
          matches.map(({ section, settings }) => (
            <AdvancedSectionCard
              key={section.id}
              section={section}
              open={openIds.has(section.id)}
              onOpenChange={(next) => setSectionOpen(section.id, next)}
              config={config}
              onChange={onChange}
              errorFor={errorFor}
              // A section that matched as a whole shows as it normally would. Settings that
              // matched one by one are shown by name, even one that hangs off a switch.
              visible={
                !isSearching || settings.length === section.settings.length
                  ? null
                  : new Set(settings.map((setting) => setting.path))
              }
            />
          ))
        )}
      </SheetBody>

      <AdvancedSettingsFooter
        changedTotal={totalChangedCount(config)}
        onResetAll={() => onChange(resetAllAdvanced(config))}
        onDone={() => onOpenChange(false)}
      />
    </Drawer>
  );
}
