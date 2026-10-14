import { redirect } from "next/navigation";
import { getSession } from "../lib/session";

/**
 * The site root has no page of its own: a signed-in user goes to the dashboard and anyone
 * else to sign-in.
 *
 * It checks the session itself rather than leaving `/overview`'s layout to bounce a
 * visitor, because that bounce would add `?next=/overview` to a sign-in nobody asked to
 * return from.
 */
export default async function HomePage() {
  const session = await getSession();
  redirect(session === null ? "/sign-in" : "/overview");
}
