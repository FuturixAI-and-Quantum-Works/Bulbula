"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, NavItem, Stack, Text, VisuallyHidden } from "@voxai/ui";
import { FOOTER_ENTRIES, isEntryActive, NAV_SECTIONS, PINNED_ENTRIES } from "./navigation";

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

export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  const pathname = usePathname();

  return (
    /*
      A real `nav` with a name. There is more than one navigation landmark on the
      page once the header lands, and a screen reader listing two unnamed "navigation"
      regions gives the user no way to choose. The name is visually hidden because
      the sidebar's purpose is obvious to anyone who can see it.
    */
    <Stack as="nav" gap="lg" aria-labelledby="sidebar-nav-heading" className="py-4 grow">
      <VisuallyHidden as="span" id="sidebar-nav-heading">
        Dashboard
      </VisuallyHidden>

      {/*
        Overview and Connections sit above the groups, with no heading. `px-2` on
        the group rather than on each item, so the focus ring and the hover fill
        still reach the full width of the rail instead of stopping short of it.
      */}
      <Stack gap="xs" className="px-2">
        {PINNED_ENTRIES.map((entry) => (
          <NavItem
            key={entry.href}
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

      {NAV_SECTIONS.map((section) => (
        /*
          Each group is labelled, so "Operations" and "Build" are structure rather
          than decoration. `role="group"` with `aria-labelledby` is what ties the
          heading to the items under it; without it the heading is just text that
          happens to sit above them.
        */
        <Stack
          key={section.title}
          gap="xs"
          role="group"
          aria-labelledby={`nav-section-${section.title}`}
          className="px-2"
        >
          {collapsed ? (
            // Collapsed, the heading has nowhere to go — a 56px rail cannot hold
            // "Operations" and truncating it to "Op…" is noise. It stays in the
            // accessibility tree so the grouping survives for a screen reader.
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

          {section.entries.map((entry) => (
            <NavItem
              key={entry.href}
              // Next's `Link`, not a bare anchor. Without it every click is a
              // full document load: the shell tears down and rebuilds, the
              // sidebar flashes, and the scroll position in the content region is
              // lost. `NavItem` defaults to `a` precisely so the design system
              // does not depend on Next, which makes passing this the app's job.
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
      ))}

      {/*
        The workspace, last. `mt-auto` pushes it to the foot of the nav when the
        rail is taller than the list, and does nothing when it is not.
      */}
      <Stack gap="xs" className="px-2 mt-auto">
        {FOOTER_ENTRIES.map((entry) => (
          <NavItem
            key={entry.href}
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
    </Stack>
  );
}
