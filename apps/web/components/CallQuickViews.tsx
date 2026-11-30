import Link from "next/link";
import { Badge, ButtonLink, Row } from "@voxai/ui";
import type { Route } from "next";
import { formatCount } from "../lib/format";

/**
 * One-click views of the call log: the questions people open this page to ask,
 * as links, beside the search and the filters panel. Each is a URL, so it can be bookmarked and the
 * browser's back button works, and the one matching the current filters is marked.
 */

type QuickView = {
  readonly label: string;
  readonly href: Route;
  /** The filters this view sets, all others empty. */
  readonly params: Readonly<Record<string, string>>;
  /** Whether the number of calls in progress is shown beside the label. */
  readonly showsLiveCount?: true;
};

const VIEWS = [
  { label: "All calls", href: "/calls", params: {} },
  {
    // Every call the live rule counts, ringing ones included, so the view lists the
    // calls its count says rather than only the connected ones.
    label: "Live now",
    href: "/calls?live=now",
    params: { live: "now" },
    showsLiveCount: true,
  },
  { label: "Today", href: "/calls?range=today", params: { range: "today" } },
  { label: "Failed", href: "/calls?status=failed", params: { status: "failed" } },
  { label: "No answer", href: "/calls?status=no_answer", params: { status: "no_answer" } },
] as const satisfies readonly QuickView[];

/** The filter keys a view can set, which are the ones compared for "current". */
const VIEW_KEYS = ["status", "direction", "agentId", "range", "from", "to", "search", "live"];

function isCurrent(view: QuickView, params: Readonly<Record<string, string>>): boolean {
  return VIEW_KEYS.every((key) => (params[key] ?? "") === (view.params[key] ?? ""));
}

export type CallQuickViewsProps = {
  params: Readonly<Record<string, string>>;
  /** Calls in progress right now, shown beside "Live now" when there are any. */
  liveCount: number;
};

export function CallQuickViews({ params, liveCount }: CallQuickViewsProps) {
  return (
    <Row as="nav" aria-label="Quick views" gap="xs" wrap>
      {VIEWS.map((view) => {
        const current = isCurrent(view, params);
        const showCount = "showsLiveCount" in view && liveCount > 0;
        // "Live now" only while something is live, or while it is the view being shown:
        // a standing link to an empty list is one more thing to read for nothing.
        if ("showsLiveCount" in view && liveCount === 0 && !current) return null;
        return (
          <ButtonLink
            key={view.label}
            as={Link}
            href={view.href}
            size="sm"
            variant={current ? "secondary" : "ghost"}
            aria-current={current ? "page" : undefined}
          >
            {view.label}
            {showCount ? (
              <Badge tone="live" size="sm" className="ms-1">
                {formatCount(liveCount)}
              </Badge>
            ) : null}
          </ButtonLink>
        );
      })}
    </Row>
  );
}
