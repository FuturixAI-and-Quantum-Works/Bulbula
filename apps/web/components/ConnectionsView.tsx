import { cookies } from "next/headers";
import { providerKinds } from "@voxai/core";
import { listCredentials } from "@voxai/db";
import { canVerify, verificationUnavailableReason } from "@voxai/providers";
import { clearGoogleCalendarOutcome } from "../app/(dashboard)/connections/actions";
import { ConnectionsList } from "./ConnectionsList";
import { OutcomeToast } from "./OutcomeToast";
import {
  comingSoonItems,
  otherKindsServedBy,
  providerNote,
  runnableIn,
  type ConnectionItem,
  type SignInOption,
} from "../lib/connections";
import {
  GOOGLE_CALENDAR_OUTCOME_COOKIE,
  GOOGLE_CALENDAR_SETUP_HINT,
  googleCalendarClient,
  parseGoogleCalendarOutcome,
} from "../lib/google-calendar-sign-in";
import { getProviderUsage, usageKey } from "../lib/provider-usage";

/**
 * The contents of the Connections page, for whichever route renders it.
 *
 * The route owns the session: it resolves the workspace, decides who may edit, and
 * passes both in. This component owns everything below that, so moving the page to
 * another URL means changing one file that calls it.
 *
 * ## What reaches the browser
 *
 * Every credential is encrypted before it reaches the database and is never read back
 * for display. `listCredentials` returns metadata columns and no ciphertext, so what
 * the client component receives is which providers have a row, the masked tail of each
 * secret, whether a test has passed, and the last failure's message. There is no path
 * from this page to a plaintext key.
 *
 * ## One query each, not one per provider
 *
 * The page lists every runnable provider in five layers. Reading credentials and usage
 * once and joining in memory keeps that at three round trips whatever the catalogue
 * grows to.
 */

/** What the toast says once Google Calendar is connected: who it is, and where to go next. */
function calendarConnectedNote(account: string | null): string {
  const booking =
    account === null ? "Agents can now book into it." : `Agents can now book into ${account}.`;
  return `${booking} Choose the calendar and your opening hours in an agent's Tools and apps section, under Appointment booking.`;
}

export type ConnectionsViewProps = {
  workspaceId: string;
  /** Whether the signed-in user may connect, test and disconnect providers. */
  canEdit: boolean;
};

export async function ConnectionsView({ workspaceId, canEdit }: ConnectionsViewProps) {
  const [credentials, usage] = await Promise.all([
    listCredentials({ workspaceId }),
    getProviderUsage(workspaceId),
  ]);
  const byProvider = new Map(credentials.map((credential) => [credential.provider, credential]));

  // Google Calendar is connected by signing in, which needs the operator's OAuth client.
  const googleSignIn: SignInOption =
    googleCalendarClient() === null
      ? { kind: "unavailable", reason: GOOGLE_CALENDAR_SETUP_HINT }
      : { kind: "available", href: "/api/calendar/google/start", label: "Sign in with Google" };
  // How the last Google sign-in ended, left by its callback route for a minute.
  const calendarSignIn = parseGoogleCalendarOutcome(
    (await cookies()).get(GOOGLE_CALENDAR_OUTCOME_COOKIE)?.value,
  );

  const items: ConnectionItem[] = providerKinds.flatMap((kind) =>
    runnableIn(kind).map((provider): ConnectionItem => {
      const stored = byProvider.get(provider.id);
      const isTestable = canVerify(kind, provider.id);
      return {
        kind,
        id: provider.id,
        name: provider.name,
        fields: provider.credentials,
        docsUrl: provider.docsUrl ?? null,
        isConnected: stored !== undefined,
        displayHint: stored?.displayHint ?? null,
        verifiedAt: stored?.verifiedAt ?? null,
        lastErrorMessage: stored?.lastErrorMessage ?? null,
        isTestable,
        untestableReason: isTestable ? null : verificationUnavailableReason(provider.id),
        agentCount: usage.agentCounts.get(usageKey(kind, provider.id)) ?? 0,
        agentNames: usage.agentNames.get(usageKey(kind, provider.id)) ?? [],
        note: providerNote(provider),
        knowledgeBaseCount: usage.knowledgeBaseCounts.get(usageKey(kind, provider.id)) ?? 0,
        alsoCovers: otherKindsServedBy(kind, provider.id),
        signIn: provider.signIn === "google" ? googleSignIn : null,
      };
    }),
  );

  return (
    <>
      {calendarSignIn === null ? null : calendarSignIn.ok ? (
        <OutcomeToast
          tone="success"
          title="Google Calendar connected"
          description={calendarConnectedNote(calendarSignIn.account)}
          onShown={clearGoogleCalendarOutcome}
        />
      ) : (
        <OutcomeToast
          tone="error"
          title="Google Calendar not connected"
          description={calendarSignIn.message}
          onShown={clearGoogleCalendarOutcome}
        />
      )}
      <ConnectionsList items={items} comingSoon={comingSoonItems()} canEdit={canEdit} />
    </>
  );
}
