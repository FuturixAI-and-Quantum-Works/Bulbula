"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Breadcrumbs, type BreadcrumbItem } from "@voxai/ui";
import { buildBreadcrumbTrail } from "../lib/breadcrumbs";
import { recordLabelSchema } from "../lib/shell-search-schema";

/**
 * The header's trail, with record names filled in.
 *
 * The path says `/agents/5b7c…`; the header should say "Agents / Order support".
 * The names are not in the URL, so each record crumb asks `/api/shell/label` and
 * shows its generic fallback ("Agent") until the answer lands. A failed or missing
 * lookup leaves the fallback in place: a crumb that says "Agent" is accurate, one
 * that says nothing, or "undefined", is not.
 *
 * The trail is the page's location and title in one. It is deliberately not an
 * `h1`: every page already renders its own through `PageHeader`, and two of them
 * in one document is worse for a screen reader than none.
 */

export function AppBreadcrumbs() {
  const pathname = usePathname();
  const trail = buildBreadcrumbTrail(pathname);

  // The pending record, if any. At most one per trail, and always the last crumb.
  const pending = trail.find((crumb) => crumb.kind === "record");
  const pendingKey = pending === undefined ? null : `${pending.record}:${pending.id}`;

  const [resolved, setResolved] = useState<{ key: string; label: string } | null>(null);

  useEffect(() => {
    if (pending === undefined || pendingKey === null) return;
    const controller = new AbortController();

    fetch(`/api/shell/label?${new URLSearchParams({ record: pending.record, id: pending.id })}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const body = recordLabelSchema.safeParse(await response.json());
        if (body.success) setResolved({ key: pendingKey, label: body.data.label });
      })
      .catch(() => {
        // An aborted request (the user navigated on) or a network failure. Either
        // way the fallback label stays, which is the correct outcome.
      });

    return () => controller.abort();
    // `pending` is derived from the same path as `pendingKey`; the key is the
    // identity that should retrigger the lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey]);

  const items: BreadcrumbItem[] = trail.map((crumb) => {
    if (crumb.kind === "static") {
      return crumb.href === undefined
        ? { label: crumb.label }
        : { label: crumb.label, href: crumb.href };
    }
    return {
      label: resolved !== null && resolved.key === pendingKey ? resolved.label : crumb.fallback,
    };
  });

  if (items.length === 0) return null;
  return <Breadcrumbs as={Link} items={items} />;
}
