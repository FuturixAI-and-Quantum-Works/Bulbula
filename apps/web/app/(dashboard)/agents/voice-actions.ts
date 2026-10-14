"use server";

import { z } from "zod";
import { getCredential } from "@voxai/db";
import { synthesizerFor } from "@voxai/providers";
import { runAction } from "../../../lib/action";
import { loadVoices, type VoiceListResult } from "../../../lib/voice-catalog";

/**
 * The voices a provider offers this workspace.
 *
 * A server action rather than an API route because the credential has to be decrypted
 * on the server and must never reach the browser: the action reads it, hands it to the
 * adapter, and returns only the voice list. Like every action here it re-reads the
 * session, since a server action is a public endpoint whichever component calls it.
 *
 * Any workspace member may list voices. It reads a catalogue through a key the
 * workspace already holds and changes nothing, so the admin-only rule that guards
 * connecting a provider does not apply.
 */

const providerSchema = z.string().min(1).max(64);

export async function listProviderVoices(provider: string): Promise<VoiceListResult> {
  return runAction(
    { role: "member", returnTo: "/agents" },
    async ({ workspace }): Promise<VoiceListResult> => {
      const parsed = providerSchema.safeParse(provider);
      if (!parsed.success) {
        return { status: "unsupported" };
      }

      return loadVoices(parsed.data, {
        loadCredentials: (id) => getCredential({ workspaceId: workspace.id, provider: id }),
        adapterFor: synthesizerFor,
      });
    },
  );
}
