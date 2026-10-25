import Link from "next/link";
import { ButtonLink, Row } from "@voxai/ui";
import type { Route } from "next";

/**
 * One-click views of the call history: the questions people open this page to ask,
 * as links, above the full filter bar. Each is a URL, so it can be bookmarked and the
 * browser's back button works, and the one matching the current filters is marked.
 */

type QuickView = {
  readonly label: string;
  readonly href: Route;
  /** The filters this view sets, all others empty. */
  readonly params: Readonly<Record<string, string>>;
};

const VIEWS = [
  { label: "All calls", href: "/calls", params: {} },
  { label: "Live now", href: "/calls?status=in_progress", params: { status: "in_progress" } },
  { label: "Today", href: "/calls?range=today", params: { range: "today" } },
  { label: "Failed", href: "/calls?status=failed", params: { status: "failed" } },
  { label: "No answer", href: "/calls?status=no_answer", params: { status: "no_answer" } },
] as const satisfies readonly QuickView[];

/** The filter keys a view can set, which are the ones compared for "current". */
const VIEW_KEYS = ["status", "direction", "agentId", "range", "from", "to", "search"];

function isCurrent(view: QuickView, params: Readonly<Record<string, string>>): boolean {
  return VIEW_KEYS.every((key) => (params[key] ?? "") === (view.params[key] ?? ""));
}

export type CallQuickViewsProps = { params: Readonly<Record<string, string>> };

export function CallQuickViews({ params }: CallQuickViewsProps) {
  return (
    <Row as="nav" aria-label="Quick views" gap="xs" wrap>
      {VIEWS.map((view) => {
        const current = isCurrent(view, params);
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
          </ButtonLink>
        );
      })}
    </Row>
  );
}
