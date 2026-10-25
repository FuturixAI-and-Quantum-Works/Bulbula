"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Callout, Stack, TextLink } from "@voxai/ui";
import { APP_CONNECTED_MESSAGE, type AppConnectedMessage } from "../lib/mcp-sign-in-outcome";

/**
 * Shown in the pop-up an app sign-in finished in. Tells the page that opened it how
 * the sign-in went, then closes, so the person is back on their agent with nothing
 * lost. If the pop-up was opened some other way and has no opener, it stays and says
 * where to go instead.
 */

export type AppConnectedNoticeProps = {
  ok: boolean;
  /** The app's name on success, or the reason on failure. */
  detail: string;
};

export function AppConnectedNotice({ ok, detail }: AppConnectedNoticeProps) {
  useEffect(() => {
    // SAFETY: the DOM types `window.opener` as `any`; it is the opening window or null.
    const opener = window.opener as Window | null;
    if (opener === null) return;
    const message: AppConnectedMessage = {
      type: APP_CONNECTED_MESSAGE,
      ok,
      name: ok ? detail : null,
    };
    // To our own origin only: the opener is the agent page, never another site.
    opener.postMessage(message, window.location.origin);
    window.close();
  }, [ok, detail]);

  return (
    <Stack gap="md" className="p-6">
      <Callout
        tone={ok ? "success" : "danger"}
        title={ok ? `${detail} connected` : "Not connected"}
      >
        {ok ? "You can close this window and go back to your agent." : detail}
      </Callout>
      <TextLink as={Link} href="/tools">
        Go to Tools and apps
      </TextLink>
    </Stack>
  );
}
