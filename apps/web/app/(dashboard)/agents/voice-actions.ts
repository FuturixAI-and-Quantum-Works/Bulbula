"use server";

import { z } from "zod";
import { getCredential } from "@voxai/db";
import { synthesizerFor } from "@voxai/providers";
import { runAction } from "../../../lib/action";
import { loadVoices, type VoiceListResult } from "../../../lib/voice-catalog";
import {
  speakVoiceSample,
  VOICE_SAMPLE_MAX_CHARACTERS,
  type VoiceSampleRequest,
  type VoiceSampleResult,
} from "../../../lib/voice-sample";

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

const sampleSchema = z.object({
  provider: providerSchema,
  model: z.string().min(1).max(200),
  voiceId: z.string().min(1).max(200),
  text: z
    .string()
    .min(1)
    .max(VOICE_SAMPLE_MAX_CHARACTERS * 4),
  language: z.string().min(2).max(35).optional(),
});

/**
 * A voice speaking a line, as a WAV data URL, for voices whose provider has no sample
 * clip. Any member may call it: it spends the workspace's own provider quota on one
 * short line and changes nothing.
 */
export async function previewVoiceLine(request: VoiceSampleRequest): Promise<VoiceSampleResult> {
  return runAction(
    { role: "member", returnTo: "/agents" },
    async ({ workspace }): Promise<VoiceSampleResult> => {
      const parsed = sampleSchema.safeParse(request);
      if (!parsed.success)
        return { status: "error", message: "Choose a voice and a line to hear." };

      return speakVoiceSample(parsed.data, {
        loadCredentials: (id) => getCredential({ workspaceId: workspace.id, provider: id }),
        adapterFor: synthesizerFor,
      });
    },
  );
}
