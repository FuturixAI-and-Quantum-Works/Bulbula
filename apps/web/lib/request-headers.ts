/**
 * Headers this app sets on its own requests.
 *
 * A separate module rather than a constant exported from `middleware.ts`, because
 * middleware and a server layout run in different runtimes. Importing from the
 * middleware file to get one string would pull its module graph — and the edge
 * runtime it targets — into the Node server bundle, which is a real bundling hazard
 * for the sake of a name. A shared module both sides import has no such cost.
 */

/**
 * The path the user actually requested, set by `middleware.ts` and read by the
 * dashboard layout.
 *
 * It exists because a server layout cannot read the current pathname: there is no API
 * for it, and the layout runs before the page that knows its own path. The layout
 * needs it so `requireWorkspace` can redirect an unauthenticated user to
 * `/sign-in?next=<path>` rather than to a bare sign-in page that loses where they were
 * going.
 *
 * Treated as untrusted on the way out even though we set it: it ends up in a redirect,
 * and `safeNextPath` validates it before it is followed. Middleware overwrites rather
 * than appends for the same reason, so a client cannot supply its own.
 */
export const PATHNAME_HEADER = "x-voxai-pathname";
