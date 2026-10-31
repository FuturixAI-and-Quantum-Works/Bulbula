import {
  Analytics01Icon,
  BookOpen01Icon,
  Call02Icon,
  Home01Icon,
  Megaphone01Icon,
  PlugSocketIcon,
  Robot01Icon,
  Settings02Icon,
  SmartPhone01Icon,
  UserGroupIcon,
  WrenchIcon,
} from "@hugeicons/core-free-icons";
import type { Route } from "next";
import type { IconSvgElement } from "@voxai/ui";

/**
 * The dashboard's information architecture, in one place.
 *
 * Two reasons it is a module of data rather than markup spread across a sidebar
 * component.
 *
 * The first is typing. `NavItem` takes an `as` prop so it can render Next's
 * `Link`, and reaching `Link` that way costs the `typedRoutes` check on `href` —
 * the prop is typed `string` by the time it arrives. Declaring every destination
 * here as `Route` recovers that: a typo or a deleted page is a compile error in
 * this file instead of a 404 a user finds.
 *
 * The second is that the sidebar, the mobile drawer, the breadcrumbs and the
 * command palette all describe the same destinations, and a second copy of a list
 * this long drifts within a week.
 *
 * Grouped the way the ElevenLabs agents app groups its own: a home at the top, the
 * agents themselves, what configures them, what monitors them, and how they are
 * deployed to callers. Each group is a stage of the same job, so the nav reads top
 * to bottom as build, watch, ship.
 */

export type NavEntry = {
  href: Route;
  label: string;
  icon: IconSvgElement;
  /**
   * A path prefix that also marks this entry active, when it differs from `href`.
   * Settings lives under `/settings/workspace` but owns all of `/settings`.
   */
  match?: string;
  /** The sidebar shows how many calls are connected right now beside this entry. */
  showsLiveCount?: true;
};

export type NavSection = {
  /** The group's heading. Omitted for the untitled group at the top. */
  title?: string;
  /** A quick "create" for the group, shown as a plus beside its heading. */
  create?: { href: Route; label: string };
  entries: readonly NavEntry[];
};

export const NAV_SECTIONS = [
  {
    entries: [{ href: "/overview", label: "Home", icon: Home01Icon }],
  },
  {
    title: "Agents",
    create: { href: "/agents/new", label: "Create agent" },
    entries: [{ href: "/agents", label: "Agents", icon: Robot01Icon }],
  },
  {
    title: "Configure",
    entries: [
      { href: "/knowledge", label: "Knowledge base", icon: BookOpen01Icon },
      { href: "/tools", label: "Tools and apps", icon: WrenchIcon },
    ],
  },
  {
    title: "Monitor",
    entries: [
      { href: "/calls", label: "Calls", icon: Call02Icon, showsLiveCount: true },
      { href: "/analytics", label: "Analytics", icon: Analytics01Icon },
    ],
  },
  {
    title: "Deploy",
    entries: [
      { href: "/numbers", label: "Phone numbers", icon: SmartPhone01Icon },
      { href: "/campaigns", label: "Outbound campaigns", icon: Megaphone01Icon },
      { href: "/audiences", label: "Contact lists", icon: UserGroupIcon },
    ],
  },
] as const satisfies readonly NavSection[];

/** At the foot of the sidebar, apart from the work itself. */
export const FOOTER_ENTRIES = [
  { href: "/connections", label: "Connections", icon: PlugSocketIcon },
  { href: "/settings/workspace", label: "Settings", icon: Settings02Icon, match: "/settings" },
] as const satisfies readonly NavEntry[];

/**
 * Pages that are reached from inside another page rather than from the sidebar. The
 * sidebar has one Settings entry; Usage is its second tab, so it is findable from search
 * and not repeated in the rail.
 */
const SEARCH_ONLY_ENTRIES = [
  { href: "/settings/usage", label: "Usage", icon: Analytics01Icon },
] as const satisfies readonly NavEntry[];

/** Every destination, for the command palette and the breadcrumbs. */
export const ALL_NAV_ENTRIES: readonly NavEntry[] = [
  ...NAV_SECTIONS.flatMap((section): readonly NavEntry[] => section.entries),
  ...FOOTER_ENTRIES,
  ...SEARCH_ONLY_ENTRIES,
];

export function isEntryActive(entry: NavEntry, pathname: string): boolean {
  const prefix = entry.match ?? entry.href;
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
