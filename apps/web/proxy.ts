import { NextResponse, type NextRequest } from "next/server";
import { PATHNAME_HEADER } from "./lib/request-headers";

/**
 * Carries the requested path into the dashboard layout.
 *
 * The problem this solves: `requireWorkspace()` redirects an unauthenticated user to
 * `/sign-in?next=<path>` so they land back where they were going, but a server
 * layout cannot read the current pathname — there is no API for it, and the layout
 * runs before the page that does know its own path. So without this, every dashboard
 * route redirected to a bare `/sign-in` and a link to a specific agent lost its
 * destination.
 *
 * This runs in the one place the pathname is available, so it puts it in a request
 * header the layout reads back.
 *
 * `proxy.ts` exporting `proxy`, not `middleware.ts` exporting `middleware`. Next 16
 * renamed the convention and warns on the old names at build time; the file name and
 * the export name both have to match or the request runs through nothing and the
 * header is silently absent. Verified against Next's own `PROXY_FILENAME` constant
 * and the error it throws for a file that exports neither `proxy` nor a default.
 *
 * What this deliberately does NOT do is authenticate. It never looks at a cookie and
 * never decides whether to let the request through. That stays in
 * `requireWorkspace()`, which verifies the session against Better Auth and the
 * workspace against our own table. This runs on every matched request including
 * prefetches, and a gate here that trusted the mere presence of a cookie would be
 * weaker than the one already in place while looking like a second layer of
 * security. One real check beats two half ones.
 */

export function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);

  /*
    The path plus its query, so a filtered call list returns to the same filter
    rather than to the unfiltered page. Set rather than appended, and read from the
    URL Next parsed rather than from any incoming header, so a client cannot smuggle
    its own value in — the destination ends up in a redirect, and a header a caller
    controls is exactly how that becomes an open redirect. `safeNextPath` validates
    it again before it is followed, but not being forgeable in the first place is
    better than being caught later.
  */
  requestHeaders.set(PATHNAME_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  /*
    Only the routes that can redirect to sign-in. Running on static assets, the auth
    endpoints, and Next's internals would be pure overhead on every request for a
    header none of them read.
  */
  matcher: [
    "/overview/:path*",
    "/agents/:path*",
    "/calls/:path*",
    "/campaigns/:path*",
    "/numbers/:path*",
    "/knowledge/:path*",
    "/analytics/:path*",
    "/connections/:path*",
    "/tools/:path*",
    "/settings/:path*",
  ],
};
