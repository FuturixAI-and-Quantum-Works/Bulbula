import type { RunnableTelephonyProviderId } from "@voxai/core";
import { exotelAdapter } from "./exotel";
import { plivoAdapter } from "./plivo";
import { telnyxAdapter } from "./telnyx";
import type { TelephonyAdapter } from "./types";
import { twilioAdapter } from "./twilio";
import { vonageAdapter } from "./vonage";
import { webAdapter } from "./web";

/**
 * The telephony adapters, by provider id.
 *
 * Deliberately a partial map over the registry's telephony providers rather than a
 * total one, matching the STT, LLM and TTS registries. `@voxai/core` lists `sip`
 * because it is a real provider the UI may offer; nothing here implements it (it needs a
 * media gateway, see `docs/design/generic-sip.md`), so it is absent rather than present
 * with a stub.
 *
 * That distinction earns its keep. A stub returning `err("internal")` would satisfy the
 * type and then look implemented to every caller: the UI would offer a SIP trunk, a user
 * would connect it, and the first call would fail with a message that reads like our
 * bug rather than a missing feature.
 *
 * Keyed by exactly the catalogue's runnable ids, so the `runnable` flag and this map
 * cannot disagree without failing the typecheck.
 */
export const telephonyAdapters = {
  twilio: twilioAdapter,
  plivo: plivoAdapter,
  telnyx: telnyxAdapter,
  exotel: exotelAdapter,
  vonage: vonageAdapter,
  web: webAdapter,
} satisfies Readonly<Record<RunnableTelephonyProviderId, TelephonyAdapter>>;

export type ImplementedTelephonyProviderId = keyof typeof telephonyAdapters;

/**
 * Looks up a telephony adapter.
 *
 * Returns undefined rather than throwing, because the id comes from a stored agent
 * config that may name a provider we have not implemented, and that has to surface as
 * a configuration error rather than crash a worker mid-call.
 */
export function telephonyFor(providerId: string): TelephonyAdapter | undefined {
  if (!Object.hasOwn(telephonyAdapters, providerId)) return undefined;
  // SAFETY: the guard above established that `providerId` is one of this map's own
  // keys, which is exactly what `ImplementedTelephonyProviderId` enumerates. The
  // assertion narrows the index type; it does not assume a value is present.
  return telephonyAdapters[providerId as ImplementedTelephonyProviderId];
}

export const implementedTelephonyAdapters: readonly TelephonyAdapter[] =
  Object.values(telephonyAdapters);
