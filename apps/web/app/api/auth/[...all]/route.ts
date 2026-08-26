import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";

/**
 * Every auth endpoint, mounted under one catch-all route.
 *
 * Better Auth handles sign-in, sign-out, OAuth callbacks, email verification,
 * password reset, and the organization endpoints behind this single handler, so
 * there is no route per operation to keep in sync with the client.
 *
 * `getAuth()` is called per request rather than at module load. The instance is
 * cached, but deferring the first construction keeps a build that has no
 * DATABASE_URL from failing while collecting page data.
 */

export async function GET(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).GET(request);
}

export async function POST(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).POST(request);
}
