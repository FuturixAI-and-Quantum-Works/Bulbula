import {
  Analytics01Icon,
  BookOpen01Icon,
  Call02Icon,
  DashboardSquare01Icon,
  Megaphone01Icon,
  PlugSocketIcon,
  Robot01Icon,
  Settings02Icon,
  TelephoneIcon,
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
 * this file instead of a 404 a user finds. `Route` is the type Next generates
 * from the real route tree, so it stays in step with the filesystem
 * automatically.
 *
 * The second is that the sidebar, the mobile drawer, the breadcrumbs and the
 * command palette all describe the same destinations, and a second copy of a list
 * this long drifts within a week.
 */

export type NavEntry = {
  /** Destination. `Route` is checked against the generated route tree. */
  href: Route;
  label: string;
  icon: IconSvgElement;
  /**
   * Longest path prefix that should light this item up, when it differs from
   * `href`.
   *
   * `/agents/[agentId]` has to mark `/agents` as current, so matching has to be
   * prefix-based rather than an equality check. Left undefined when `href` is
   * already the right prefix, which is all of them today.
   */
  match?: string;
};

export type NavSection = {
  /**
   * The group's heading. Rendered as a real label above the group and used as
   * the accessible name of the group itself, so a screen reader user can tell
   * where one section ends and the next begins.
   */
  title: string;
  entries: readonly NavEntry[];
};

/**
 * The nav, grouped by what a user is doing rather than by our data model.
 *
 * Three tiers. A pinned top: the overview, and Connections, which is the first
 * thing a self-hoster does — nothing else in the product works until a provider is
 * connected, so it sits where the eye lands rather than under a Settings heading
 * three scrolls down. Then the two working groups, which follow the working day:
 * the thing that is live now first, the things you configure second, each ordered
 * by how often it is opened. Then the workspace itself, at the foot.
 *
 * The top and the foot have no heading because neither is a group: a heading over
 * one or two items reads as a mistake.
 */
export const PINNED_ENTRIES = [
  {
    href: "/overview",
    label: "Overview",
    icon: DashboardSquare01Icon,
  },
  {
    href: "/connections",
    label: "Connections",
    icon: PlugSocketIcon,
  },
] as const satisfies readonly NavEntry[];

export const NAV_SECTIONS = [
  {
    // What is happening on the phones. Checked many times a day.
    title: "Operations",
    entries: [
      { href: "/calls", label: "Calls", icon: Call02Icon },
      { href: "/campaigns", label: "Campaigns", icon: Megaphone01Icon },
      { href: "/analytics", label: "Analytics", icon: Analytics01Icon },
    ],
  },
  {
    // What the agents are made of. Edited deliberately, in sessions, rather
    // than monitored.
    title: "Build",
    entries: [
      { href: "/agents", label: "Agents", icon: Robot01Icon },
      { href: "/knowledge", label: "Knowledge", icon: BookOpen01Icon },
      { href: "/tools", label: "Tools", icon: WrenchIcon },
      { href: "/numbers", label: "Numbers", icon: TelephoneIcon },
    ],
  },
] as const satisfies readonly NavSection[];

/** Set up once, revisited rarely. Pinned to the foot of the rail. */
export const FOOTER_ENTRIES = [
  { href: "/settings/workspace", label: "Workspace", icon: Settings02Icon },
] as const satisfies readonly NavEntry[];

/** Every destination, in nav order, for anything that lists them all. */
export const ALL_NAV_ENTRIES: readonly NavEntry[] = [
  ...PINNED_ENTRIES,
  ...NAV_SECTIONS.flatMap((section): readonly NavEntry[] => section.entries),
  ...FOOTER_ENTRIES,
];

/**
 * Whether a nav entry is the user's current location.
 *
 * A prefix match on a path *segment*, not a string prefix. `pathname.startsWith`
 * alone would mark `/calls` current while the user is on a hypothetical
 * `/calls-archive`, because the string genuinely starts with `/calls`. Comparing
 * up to a `/` boundary is what makes `/agents/abc` match `/agents` while
 * `/agentsomething` does not.
 *
 * The `active` prop this feeds sets `aria-current="page"`, so getting this wrong
 * is an accessibility bug as well as a visual one: two items would both claim to
 * be the current page.
 */
export function isEntryActive(entry: NavEntry, pathname: string): boolean {
  const prefix = entry.match ?? entry.href;
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
