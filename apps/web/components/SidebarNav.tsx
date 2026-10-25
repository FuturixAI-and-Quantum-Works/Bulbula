"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { Icon, NavItem, Row, Stack, Text, TextLink, VisuallyHidden } from "@voxai/ui";
import {
  FOOTER_ENTRIES,
  isEntryActive,
  NAV_SECTIONS,
  type NavEntry,
  type NavSection,
} from "./navigation";

/**
 * The dashboard's navigation list.
 *
 * A client component because the active item depends on the current path, and
 * `usePathname` is the only way to know it without threading the path down from
 * every layout. It renders the same list in the persistent sidebar and inside the
 * mobile drawer, which is why the collapsed rail and the drawer are props rather
 * than two components.
 *
 * Laid out after the ElevenLabs agents app: plain sentence-case group headings in
 * muted ink rather than uppercase eyebrows, dense rows, and a "+" beside a group's
 * heading where that group has something to create.
 */

export type SidebarNavProps = {
  /**
   * Icon-only rail. Labels become each item's accessible name, which `NavItem`
   * handles, and the section headings are hidden rather than truncated to two
   * letters.
   */
  collapsed?: boolean;
  /**
   * Called when a nav item is activated, so the mobile drawer can close itself.
   * Nothing to do in the persistent sidebar, where the nav stays put.
   */
  onNavigate?: () => void;
};

/** Connections and settings, at the foot of the rail. */
const FOOTER_SECTION: NavSection = { entries: FOOTER_ENTRIES };

export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  const pathname = usePathname();

  const group = (section: NavSection, key: string, className: string) => {
    const headingId = `nav-section-${key}`;
    return (
      /*
        A titled group is labelled, so "Configure" and "Monitor" are structure
        rather than decoration. `role="group"` with `aria-labelledby` is what ties the
        heading to the items under it.
      */
      <Stack
        key={key}
        gap="none"
        {...(section.title === undefined ? {} : { role: "group", "aria-labelledby": headingId })}
        className={className}
      >
        {section.title === undefined ? null : collapsed ? (
          // A 48px rail cannot hold the heading, and truncating it is noise. It stays
          // in the accessibility tree so the grouping survives for a screen reader.
          <VisuallyHidden as="span" id={headingId}>
            {section.title}
          </VisuallyHidden>
        ) : (
          <Row gap="none" align="center" justify="between" wrap={false} className="px-2 pt-4 pb-1">
            <Text as="span" id={headingId} size="sm" weight="medium" tone="subtle">
              {section.title}
            </Text>
            {section.create === undefined ? null : (
              // The group's quick create, as ElevenLabs puts a "+" beside "Agents".
              // A link, so it opens in a new tab like any other destination.
              <TextLink
                as={Link}
                href={section.create.href}
                aria-label={section.create.label}
                tone="muted"
                onClick={onNavigate}
              >
                <Icon icon={PlusSignIcon} size="sm" />
              </TextLink>
            )}
          </Row>
        )}
        {section.entries.map((entry: NavEntry) => (
          <NavItem
            key={entry.href}
            // Next's `Link`, so a click is a client navigation rather than a full
            // document load that rebuilds the shell.
            as={Link}
            href={entry.href}
            label={entry.label}
            icon={<Icon icon={entry.icon} size="md" />}
            active={isEntryActive(entry, pathname)}
            collapsed={collapsed}
            onClick={onNavigate}
          />
        ))}
      </Stack>
    );
  };

  return (
    /*
      A real `nav` with a name, so a screen reader listing navigation regions can
      tell this one apart. The name is hidden because its purpose is plain to see.
    */
    <Stack as="nav" gap="none" aria-labelledby="sidebar-nav-heading" className="py-2 grow">
      <VisuallyHidden as="span" id="sidebar-nav-heading">
        Dashboard
      </VisuallyHidden>
      {NAV_SECTIONS.map((section: NavSection, index) =>
        group(section, section.title ?? `top-${index}`, "px-2"),
      )}
      {/* `mt-auto` pushes the footer group down when the rail is taller than the list. */}
      {group(FOOTER_SECTION, "footer", "px-2 pt-4 mt-auto")}
    </Stack>
  );
}
