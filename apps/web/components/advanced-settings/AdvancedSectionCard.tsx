"use client";

import { RefreshIcon } from "@hugeicons/core-free-icons";
import { Badge, Button, CollapsibleCard, Icon, Row, Stack } from "@voxai/ui";
import {
  changedCount,
  resetSection,
  type AdvancedSection,
  type AdvancedSectionId,
} from "../../lib/advanced-settings";
import type { AdvancedSectionProps } from "./section-types";
import { SECTION_VIEWS } from "./section-views";

/**
 * One section of the sheet as a card: its glyph, name and summary, a pill saying whether
 * anything in it differs from the defaults, and its controls once it is open.
 *
 * The pill is in the header so it stays in view whether the card is open or shut. A
 * section with changes also offers to reset itself, at the top of its body where the eye
 * lands first on opening it.
 */

export type AdvancedSectionCardProps = AdvancedSectionProps & {
  section: AdvancedSection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The id the card's root carries, which the sheet scrolls to for a refused field. */
export function sectionCardId(id: AdvancedSectionId): string {
  return `advanced-${id}`;
}

export function AdvancedSectionCard({
  section,
  open,
  onOpenChange,
  config,
  onChange,
  errorFor,
  visible,
}: AdvancedSectionCardProps) {
  const count = changedCount(section, config);
  const { icon, Body } = SECTION_VIEWS[section.id];
  const id = sectionCardId(section.id);

  return (
    <CollapsibleCard
      id={id}
      title={section.title}
      description={section.summary}
      icon={icon}
      open={open}
      onOpenChange={onOpenChange}
      aside={
        <Badge size="sm" tone={count === 0 ? "neutral" : "info"}>
          {count === 0 ? "Defaults" : `${count} changed`}
        </Badge>
      }
    >
      <Stack gap="md">
        {count === 0 ? null : (
          <Row justify="end">
            <Button
              variant="ghost"
              size="xs"
              startIcon={<Icon icon={RefreshIcon} size="xs" />}
              onClick={() => {
                onChange(resetSection(config, section));
                // The button leaves with the changes it offered to undo, so focus goes to
                // the card's header rather than to the page behind the sheet.
                document.getElementById(`${id}-trigger`)?.focus();
              }}
            >
              Reset section
            </Button>
          </Row>
        )}
        <Body config={config} onChange={onChange} errorFor={errorFor} visible={visible} />
      </Stack>
    </CollapsibleCard>
  );
}
