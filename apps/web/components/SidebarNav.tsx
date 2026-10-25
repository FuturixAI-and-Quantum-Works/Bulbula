"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, NavItem, Stack, Text, VisuallyHidden } from "@voxai/ui";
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

/** Settings, at the foot of the rail. */
const SETTINGS_SECTION: NavSection = { title: "Settings", entries: FOOTER_ENTRIES };

export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  const pathname = usePathname();

  const group = (section: NavSection, className: string) => (
    /*
      Each group is labelled, so "Build" and "Run" are structure rather than
      decoration. `role="group"` with `aria-labelledby` is what ties the heading to
      the items under it. `px-2` on the group rather than on each item, so the focus
      ring and the hover fill still reach the full width of the rail.
    */
    <Stack
      key={section.title}
      gap="xs"
      role="group"
      aria-labelledby={`nav-section-${section.title}`}
      className={className}
    >
      {collapsed ? (
        // A 56px rail cannot hold the heading, and truncating it is noise. It stays
        // in the accessibility tree so the grouping survives for a screen reader.
        <VisuallyHidden as="span" id={`nav-section-${section.title}`}>
          {section.title}
        </VisuallyHidden>
      ) : (
        <Text
          as="span"
          id={`nav-section-${section.title}`}
          eyebrow
          size="xxs"
          tone="subtle"
          className="px-3 pt-2 pb-1"
        >
          {section.title}
        </Text>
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

  return (
    /*
      A real `nav` with a name, so a screen reader listing navigation regions can
      tell this one apart. The name is hidden because its purpose is plain to see.
    */
    <Stack as="nav" gap="lg" aria-labelledby="sidebar-nav-heading" className="py-4 grow">
      <VisuallyHidden as="span" id="sidebar-nav-heading">
        Dashboard
      </VisuallyHidden>
      {NAV_SECTIONS.map((section) => group(section, "px-2"))}
      {/* `mt-auto` pushes Settings to the foot when the rail is taller than the list. */}
      {group(SETTINGS_SECTION, "px-2 mt-auto")}
    </Stack>
  );
}
