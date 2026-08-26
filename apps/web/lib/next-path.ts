/**
 * Validating the `next` parameter that carries a user back where they came from.
 *
 * `session.ts` redirects to `/sign-in?next=<path>` so that someone who followed a
 * link to a specific agent lands on that agent after signing in. That parameter
 * arrives from the URL, which makes it user input, and handing it straight to a
 * redirect is an open redirect: `/sign-in?next=https://evil.example/login` would
 * bounce a freshly authenticated user onto an attacker's page that looks exactly
 * like ours and asks them to sign in again.
 *
 * So the rule is that only a path within this app is ever followed, and anything
 * else silently becomes the default. Silently on purpose — a user who clicked a
 * tampered link cannot act on an error message about it, and showing one would only
 * tell whoever crafted the link which of their attempts got through.
 */

/** Where a signed-in user goes when there is no valid destination to return to. */
export const DEFAULT_SIGNED_IN_PATH = "/overview";

/**
 * The `next` parameter as a safe in-app path, or the default.
 *
 * Rejects, in order: a missing or repeated parameter, anything not starting with a
 * single `/`, and anything starting with `//` or `/\`. That last pair is the case
 * worth spelling out — `//evil.example` is a protocol-relative URL. It looks like a
 * path, passes a naive `startsWith("/")` check, and a browser reads it as a
 * different host. It is the way this validation is usually got wrong.
 *
 * A backslash is treated the same way because some browsers normalise `/\` to `//`
 * before resolving it.
 */
export function safeNextPath(next: string | string[] | undefined): string {
  // Absent, or repeated in the query string. `Array.isArray` rather than a
  // `typeof` check on the union: the array case is the one that carries meaning —
  // a parameter given twice means picking one would be guessing at which the user
  // meant, and a duplicated `next` is far more likely to be someone probing than a
  // real navigation.
  if (next === undefined || Array.isArray(next)) {
    return DEFAULT_SIGNED_IN_PATH;
  }

  if (!next.startsWith("/")) {
    return DEFAULT_SIGNED_IN_PATH;
  }

  if (next.startsWith("//") || next.startsWith("/\\")) {
    return DEFAULT_SIGNED_IN_PATH;
  }

  return next;
}
