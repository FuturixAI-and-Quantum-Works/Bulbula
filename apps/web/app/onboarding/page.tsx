import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@voxai/db";
import { AuthCard } from "../../components/AuthCard";
import { OnboardingForm } from "../../components/OnboardingForm";
import { getAuth } from "../../lib/auth";
import { restoreDefaultWorkspace } from "../../lib/default-workspace";
import { safeNextPath } from "../../lib/next-path";
import { requireSession } from "../../lib/session";
import { timezoneOptions } from "../../lib/timezones";
import { headers } from "next/headers";

export const metadata: Metadata = { title: "Create your workspace" };

/**
 * Creating the first workspace.
 *
 * `requireWorkspace` sends a signed-in user here when their session has no active
 * organization, or when it has one with no matching `workspace` row — which means
 * onboarding was interrupted between the two writes. Both land on the same form,
 * and the action behind it is written to be safe to run twice for exactly that
 * reason.
 *
 * `requireSession` rather than `requireWorkspace`: requiring a workspace on the
 * page whose job is to create one would redirect it to itself forever.
 */
export default async function OnboardingPage({ searchParams }: PageProps<"/onboarding">) {
  const { next } = await searchParams;
  const nextPath = safeNextPath(next);

  await requireSession("/onboarding");

  /*
    Someone who already has a working workspace does not belong here, whichever one
    their session currently points at.

    Checked against every workspace the user belongs to, not just the session's
    active organization: a fresh session starts with none selected, and checking only
    that let a returning user through to this form to create a duplicate. An
    organization with no workspace row still does not count, because that is the
    interrupted case and that user *does* belong on this form.

    This also covers a user arriving from the switcher's "New workspace" link — they
    are sent on rather than shown a form that would create a second one. That is a
    real limitation and it is the honest state of things: creating an additional
    workspace needs a flow that knows it is adding rather than bootstrapping, and it
    is not built yet.
  */
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: await headers() });
  if (session !== null) {
    const db = getDb();
    const activeOrganizationId = session.session.activeOrganizationId ?? null;
    const active =
      activeOrganizationId === null
        ? []
        : await db
            .select({ id: schema.workspace.id })
            .from(schema.workspace)
            .where(eq(schema.workspace.organizationId, activeOrganizationId))
            .limit(1);

    if (active.length > 0 || (await restoreDefaultWorkspace(db, session.session)) !== null) {
      redirect(nextPath);
    }
  }

  /*
    The zone list comes from the server, so the options offered are exactly the set
    the action validates against. Building it in the browser instead would let a
    runtime whose zone database differs from the server's offer a choice the server
    then rejects.

    `UTC` is prepended because `supportedValuesOf` returns only the IANA region
    zones and omits it, while it is both the column's default and a perfectly
    reasonable answer for a distributed team.
  */
  const timezones = timezoneOptions();

  return (
    <AuthCard
      title="Create your workspace"
      description="A workspace holds your agents, numbers and calls. Everything here can be changed later in settings."
    >
      <OnboardingForm nextPath={nextPath} timezones={timezones} />
    </AuthCard>
  );
}
