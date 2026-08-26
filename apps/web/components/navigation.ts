import {
  Analytics01Icon,
  BookOpen01Icon,
  Call02Icon,
  CreditCardIcon,
  DashboardSquare01Icon,
  Megaphone01Icon,
  PlugSocketIcon,
  Robot01Icon,
  Settings02Icon,
  TelephoneIcon,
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
 * The second is that the sidebar and the mobile drawer render the same nav, and
 * a second copy of a list this long drifts within a week.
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
   * already the right prefix, which is most of them; set explicitly for a
   * section whose landing page is nested, such as settings.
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
 * The grouping is the design decision worth explaining. The five workspace
 * resources could be one flat list, but they are not peers in use: an agent is
 * something you build once and revise, a call is something you watch and audit,
 * and a campaign is something you launch. So the sections follow the working
 * day — the thing that is live now first, the things you configure second, the
 * account third — and the order inside each section follows how often it is
 * opened.
 *
 * `/overview` sits outside a section because it has no peers, and a group of
 * one reads as a mistake.
 */
export const OVERVIEW_ENTRY = {
  href: "/overview",
  label: "Overview",
  icon: DashboardSquare01Icon,
} as const satisfies NavEntry;

export const NAV_SECTIONS = [
  {
    // What is happening on the phones. Checked many times a day, so it is first
    // and closest to the overview.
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
      { href: "/numbers", label: "Numbers", icon: TelephoneIcon },
    ],
  },
  {
    // Set up once, revisited when something breaks or the bill arrives. Each
    // href is nested, so each needs an explicit `match`: without it the prefix
    // `/settings/providers` would never mark billing as current, and worse, a
    // bare `/settings` prefix would light all three at once.
    title: "Settings",
    entries: [
      {
        href: "/settings/providers",
        label: "Providers",
        icon: PlugSocketIcon,
        match: "/settings/providers",
      },
      {
        href: "/settings/billing",
        label: "Billing",
        icon: CreditCardIcon,
        match: "/settings/billing",
      },
      {
        href: "/settings/workspace",
        label: "Workspace",
        icon: Settings02Icon,
        match: "/settings/workspace",
      },
    ],
  },
] as const satisfies readonly NavSection[];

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
