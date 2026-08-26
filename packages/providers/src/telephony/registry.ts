import { telephonyProviders, type TelephonyProviderId } from "@voxai/core";
import { plivoAdapter } from "./plivo";
import { telnyxAdapter } from "./telnyx";
import type { TelephonyAdapter } from "./types";
import { twilioAdapter } from "./twilio";
import { webAdapter } from "./web";

/**
 * The telephony adapters, by provider id.
 *
 * Deliberately a partial map over the registry's telephony providers rather than a
 * total one, matching the STT, LLM and TTS registries. `@voxai/core` lists `exotel`
 * and `sip` because they are real providers the UI may offer; nothing here implements
 * them, so they are absent rather than present with a stub.
 *
 * That distinction earns its keep. A stub returning `err("internal")` would satisfy the
 * type and then look implemented to every caller: the UI would offer Exotel, a user
 * would connect it, and the first call would fail with a message that reads like our
 * bug rather than a missing feature.
 */
export const telephonyAdapters = {
  twilio: twilioAdapter,
  plivo: plivoAdapter,
  telnyx: telnyxAdapter,
  web: webAdapter,
} satisfies Readonly<Record<string, TelephonyAdapter>>;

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

/** Whether a provider can actually place a call today. Drives the provider picker. */
export function hasTelephonyAdapter(providerId: string): boolean {
  return telephonyFor(providerId) !== undefined;
}

export const implementedTelephonyAdapters: readonly TelephonyAdapter[] =
  Object.values(telephonyAdapters);

/**
 * Providers in the catalogue with no adapter yet.
 *
 * Derived rather than hand-listed, so it cannot drift: adding `exotel.ts` and wiring it
 * into the map above removes it from here with no second edit. Exposed so the settings
 * page can mark those rows unavailable instead of hiding providers a user may be looking
 * for.
 */
export const unimplementedTelephonyProviders: readonly TelephonyProviderId[] = telephonyProviders
  .map((provider) => provider.id)
  .filter((id) => !hasTelephonyAdapter(id));
