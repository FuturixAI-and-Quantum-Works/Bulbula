"use client";

import { useCallback, useRef, useState } from "react";
import type { VoiceListResult } from "../../lib/voice-catalog";
import { withProviderName } from "../../lib/provider-message";
import { useVoiceSource } from "./voice-source";
import { providerName } from "./voice-text";

/**
 * Each provider's voices, fetched the first time something asks for them.
 *
 * Switching tabs in the library and showing four suggestions on the page ask for the same
 * list, so a list that arrived is kept and a second ask costs nothing. A failure is not
 * kept: the next ask tries again, because a provider that timed out a minute ago may not
 * now. `not_connected` and `unsupported` are answers and are kept.
 */

export type VoiceListState = { readonly status: "loading" } | VoiceListResult;

export type VoiceLists = {
  /** The state of a provider's list. `loading` until it has been asked for and has come back. */
  readonly listFor: (provider: string) => VoiceListState;
  /** Fetches the provider's list unless it is held or on its way. */
  readonly ensure: (provider: string) => void;
  /** Fetches the provider's list again, after a failure. */
  readonly retry: (provider: string) => void;
};

const LOADING: VoiceListState = { status: "loading" };
const LIST_FAILED = "The voice list could not be loaded.";

export function useVoiceLists(): VoiceLists {
  const source = useVoiceSource();
  const [lists, setLists] = useState<ReadonlyMap<string, VoiceListState>>(new Map());
  const asked = useRef(new Set<string>());

  const ensure = useCallback(
    (provider: string) => {
      if (asked.current.has(provider)) return;
      asked.current.add(provider);
      setLists((previous) => new Map(previous).set(provider, LOADING));

      source
        .listVoices(provider)
        .catch((): VoiceListResult => ({ status: "error", message: LIST_FAILED }))
        .then((result): VoiceListResult => {
          if (result.status !== "error") return result;
          asked.current.delete(provider);
          // The adapter's message opens with the registry id ("elevenlabs rejected the
          // credentials"), so it reads with the name a person knows it by.
          return {
            status: "error",
            message: withProviderName(result.message, provider, providerName(provider)),
          };
        })
        .then((result) => setLists((previous) => new Map(previous).set(provider, result)));
    },
    [source],
  );

  const retry = useCallback(
    (provider: string) => {
      asked.current.delete(provider);
      ensure(provider);
    },
    [ensure],
  );

  const listFor = (provider: string): VoiceListState => lists.get(provider) ?? LOADING;

  return { listFor, ensure, retry };
}
