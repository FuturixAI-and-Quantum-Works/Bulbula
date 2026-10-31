/**
 * The breadcrumb trail for a dashboard path.
 *
 * Pure and free of any import that reaches the database, because the header is a
 * client component and the trail is computed in the browser from `usePathname`.
 * Everything that needs a record's name (an agent, a campaign) is returned as a
 * *pending* crumb, which the header fills in by asking the server. That keeps this
 * file testable without a database and keeps names out of the URL.
 */

export type DynamicKind = "agent" | "call" | "campaign" | "knowledge" | "audience";

export type Crumb =
  | { readonly kind: "static"; readonly label: string; readonly href?: string }
  | {
      readonly kind: "record";
      readonly record: DynamicKind;
      readonly id: string;
      /** Shown until the name arrives, and if it never does. */
      readonly fallback: string;
    };

/** The section a first path segment belongs to. */
type Section = { label: string; href: string; record?: DynamicKind; singular: string };

const SECTIONS = new Map<string, Section>([
  // Labels match the sidebar's, so the crumb names the page the nav says you are on.
  ["overview", { label: "Home", href: "/overview", singular: "Home" }],
  ["connections", { label: "Connections", href: "/connections", singular: "Connections" }],
  ["calls", { label: "Calls", href: "/calls", record: "call", singular: "Call" }],
  [
    "campaigns",
    { label: "Outbound campaigns", href: "/campaigns", record: "campaign", singular: "Campaign" },
  ],
  ["analytics", { label: "Analytics", href: "/analytics", singular: "Analytics" }],
  ["agents", { label: "Agents", href: "/agents", record: "agent", singular: "Agent" }],
  [
    "knowledge",
    {
      label: "Knowledge base",
      href: "/knowledge",
      record: "knowledge",
      singular: "Knowledge base",
    },
  ],
  ["numbers", { label: "Phone numbers", href: "/numbers", singular: "Number" }],
  [
    "audiences",
    { label: "Contact lists", href: "/audiences", record: "audience", singular: "Contact list" },
  ],
  ["tools", { label: "Tools and apps", href: "/tools", singular: "Tools" }],
]);

/** Fixed second segments, which are pages rather than record ids. */
const FIXED_CHILDREN = new Map([
  ["agents/new", "New agent"],
  ["campaigns/new", "New campaign"],
  ["calls/new", "Place a call"],
  ["audiences/new", "New contact list"],
  ["tools/new", "Add a tool"],
  ["tools/custom", "Custom tool"],
]);

/**
 * The trail for a pathname, ancestors first and the current page last.
 *
 * Returns an empty trail for a path the dashboard does not own, so the header
 * shows nothing rather than a guess.
 */
export function buildBreadcrumbTrail(pathname: string): readonly Crumb[] {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  const [first, second] = segments;
  if (first === undefined) return [];

  if (first === "settings") {
    // `/settings` itself has no page, so the only crumb is the page that exists.
    if (second === "workspace") return [{ kind: "static", label: "Workspace" }];
    return second === "usage" ? [{ kind: "static", label: "Usage" }] : [];
  }

  if (first === "workspaces") {
    // Likewise `/workspaces`: workspaces are listed in the switcher, not on a page.
    return second === "new" ? [{ kind: "static", label: "New workspace" }] : [];
  }

  const section = SECTIONS.get(first);
  if (section === undefined) return [];

  if (second === undefined) {
    return [{ kind: "static", label: section.label }];
  }

  const root: Crumb = { kind: "static", label: section.label, href: section.href };

  // A new custom tool is reached from Add a tool, so the trail passes through it.
  if (first === "tools" && second === "custom" && segments[2] === "new") {
    return [
      root,
      { kind: "static", label: "Add a tool", href: "/tools/new" },
      { kind: "static", label: "New custom tool" },
    ];
  }

  const fixed = FIXED_CHILDREN.get(`${first}/${second}`);
  if (fixed !== undefined) return [root, { kind: "static", label: fixed }];

  if (section.record !== undefined) {
    return [
      root,
      { kind: "record", record: section.record, id: second, fallback: section.singular },
    ];
  }

  return [root, { kind: "static", label: second }];
}
