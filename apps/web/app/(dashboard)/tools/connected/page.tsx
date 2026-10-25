import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AppConnectedNotice } from "../../../../components/AppConnectedNotice";
import { MCP_SIGN_IN_COOKIE, parseMcpSignInOutcome } from "../../../../lib/mcp-sign-in-outcome";
import { requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "App connected" };

/**
 * Where an app sign-in started from an agent page ends, inside its pop-up. Reads the
 * outcome the callback left and hands it to the opener; see `AppConnectedNotice`.
 */
export default async function AppConnectedPage() {
  await requireWorkspace("/tools");
  const outcome = parseMcpSignInOutcome((await cookies()).get(MCP_SIGN_IN_COOKIE)?.value);
  if (outcome === null) {
    return <AppConnectedNotice ok={false} detail="This sign-in has already finished." />;
  }
  return outcome.ok ? (
    <AppConnectedNotice ok detail={outcome.name} />
  ) : (
    <AppConnectedNotice ok={false} detail={outcome.message} />
  );
}
