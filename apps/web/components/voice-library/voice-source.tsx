"use client";

import { createContext, use } from "react";
import { listProviderVoices, previewVoiceLine } from "../../app/(dashboard)/agents/voice-actions";
import type { VoiceListResult } from "../../lib/voice-catalog";
import type { VoiceSampleRequest, VoiceSampleResult } from "../../lib/voice-sample";

/**
 * Where the voice library gets voices and spoken samples.
 *
 * Both are server actions, because a provider's key is decrypted on the server and never
 * reaches the browser. Behind a context rather than imported where they are used, so the
 * development preview can hand the library a fixture: the real actions refuse without a
 * session, and a preview that cannot play anything shows nothing worth reviewing.
 */

export type VoiceSource = {
  readonly listVoices: (provider: string) => Promise<VoiceListResult>;
  readonly speak: (request: VoiceSampleRequest) => Promise<VoiceSampleResult>;
};

export const serverVoiceSource: VoiceSource = {
  listVoices: listProviderVoices,
  speak: previewVoiceLine,
};

const VoiceSourceContext = createContext<VoiceSource>(serverVoiceSource);

export const VoiceSourceProvider = VoiceSourceContext.Provider;

export function useVoiceSource(): VoiceSource {
  return use(VoiceSourceContext);
}
