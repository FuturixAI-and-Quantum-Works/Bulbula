import {
  appError,
  ok,
  providerKinds,
  type AppError,
  type ProviderId,
  type ProviderKind,
  type Result,
  type RunnableKnowledgeProviderId,
  type RunnableLlmProviderId,
  type RunnableCalendarProviderId,
  type RunnableSearchProviderId,
  type RunnableSttProviderId,
  type RunnableTelephonyProviderId,
  type RunnableTtsProviderId,
} from "@voxai/core";
import { azureSpeechCredentialProbe } from "./azure-speech";
import { cloudflareAiSearchCredentialProbe } from "./knowledge/cloudflare-ai-search";
import { mem0CredentialProbe } from "./knowledge/mem0";
import { supermemoryCredentialProbe } from "./knowledge/supermemory";
import { anthropicCredentialProbe } from "./llm/anthropic";
import { geminiCredentialProbe } from "./llm/gemini";
import {
  chatCompletionsCredentialProbe,
  openAiCompatibleProviders as compatible,
  sarvamCredentialProbe,
} from "./llm/openai-compatible";
import type { CredentialProbe as Probe } from "./probe";
import { exaCredentialProbe } from "./search/exa";
import { calComCredentialProbe } from "./calendar/cal-com";
import { calendlyCredentialProbe } from "./calendar/calendly";
import { googleCalendarCredentialProbe } from "./calendar/google-calendar";
import { assemblyCredentialProbe } from "./stt/assembly";
import { googleSpeechCredentialProbe } from "./stt/google";
import { exotelCredentialProbe } from "./telephony/exotel";
import { plivoCredentialProbe } from "./telephony/plivo";
import { telnyxCredentialProbe } from "./telephony/telnyx";
import { twilioCredentialProbe } from "./telephony/twilio";
import { vobizCredentialProbe } from "./telephony/vobiz";
import { vonageCredentialProbe } from "./telephony/vonage";
import { cartesiaCredentialProbe } from "./tts/cartesia";
import { deepgramCredentialProbe } from "./tts/deepgram";
import { elevenLabsCredentialProbe } from "./tts/elevenlabs";
import { googleTextToSpeechCredentialProbe } from "./tts/google";
import { smallestCredentialProbe } from "./tts/smallest";
import type { Credentials } from "./types";

/**
 * Testing a stored credential against the provider that issued it.
 *
 * The rules every probe obeys are in `probe.ts`.
 *
 * ## Why some providers have no probe
 *
 * A missing probe reports `unsupported` rather than guessing. Two kinds of provider
 * land there: ones whose authentication needs machinery a health check should not
 * carry (Polly's SigV4 signing), and ones
 * with nothing to call at all (a SIP trunk is negotiated at dial time; a browser
 * call has no credential). Inventing a plausible endpoint for those would put a red
 * cross next to a key that works, which is worse than admitting we cannot check.
 */

/**
 * What a probe did, as distinct from whether it passed.
 *
 * `unsupported` is not a failure and must not render as one — the credential may be
 * perfectly good. Keeping it a third outcome rather than an `Err` is what stops a
 * caller collapsing "we cannot test this" into "this is broken".
 */
export type VerificationOutcome =
  { readonly status: "verified" } | { readonly status: "unsupported"; readonly reason: string };

const openAiProbe = chatCompletionsCredentialProbe(compatible.openai);

/** A runnable provider's probe, or the reason it has none. */
type ProbeEntry = Probe | { readonly unsupported: string };

/**
 * The probes, keyed by provider kind and then by id.
 *
 * Keyed by both because `deepgram` and `openai` each appear under more than one
 * kind. Their credential happens to be the same key in both, but which probe runs
 * for which kind is a decision worth stating: a flat map by id would quietly make
 * "test the speech provider" mean "test the transcription provider".
 */
const probes = {
  stt: {
    deepgram: deepgramCredentialProbe,
    openai: openAiProbe,
    elevenlabs: elevenLabsCredentialProbe,
    gemini: geminiCredentialProbe("gemini"),
    assembly: assemblyCredentialProbe,
    "azure-speech": azureSpeechCredentialProbe,
    sarvam: sarvamCredentialProbe,
    smallest: smallestCredentialProbe,
    google: googleSpeechCredentialProbe,
  },
  llm: {
    anthropic: anthropicCredentialProbe,
    google: geminiCredentialProbe("google"),
    openai: openAiProbe,
    groq: chatCompletionsCredentialProbe(compatible.groq),
    openrouter: chatCompletionsCredentialProbe(compatible.openrouter),
    deepseek: chatCompletionsCredentialProbe(compatible.deepseek),
    together: chatCompletionsCredentialProbe(compatible.together),
    fireworks: chatCompletionsCredentialProbe(compatible.fireworks),
    cerebras: chatCompletionsCredentialProbe(compatible.cerebras),
    xai: chatCompletionsCredentialProbe(compatible.xai),
    mistral: chatCompletionsCredentialProbe(compatible.mistral),
    sarvam: sarvamCredentialProbe,
    "azure-openai": chatCompletionsCredentialProbe(compatible["azure-openai"]),
    custom: chatCompletionsCredentialProbe(compatible.custom),
  },
  tts: {
    elevenlabs: elevenLabsCredentialProbe,
    cartesia: cartesiaCredentialProbe,
    deepgram: deepgramCredentialProbe,
    openai: openAiProbe,
    "azure-speech": azureSpeechCredentialProbe,
    sarvam: sarvamCredentialProbe,
    smallest: smallestCredentialProbe,
    google: googleTextToSpeechCredentialProbe,
  },
  telephony: {
    twilio: twilioCredentialProbe,
    plivo: plivoCredentialProbe,
    vobiz: vobizCredentialProbe,
    telnyx: telnyxCredentialProbe,
    exotel: exotelCredentialProbe,
    vonage: vonageCredentialProbe,
    web: {
      unsupported:
        "Browser calls use your Bulbula session rather than a provider key, so there is nothing to connect.",
    },
  },
  knowledge: {
    "cloudflare-ai-search": cloudflareAiSearchCredentialProbe,
    supermemory: supermemoryCredentialProbe,
    mem0: mem0CredentialProbe,
  },
  search: {
    exa: exaCredentialProbe,
  },
  calendar: {
    "cal-com": calComCredentialProbe,
    calendly: calendlyCredentialProbe,
    "google-calendar": googleCalendarCredentialProbe,
  },
  // Each kind is checked against a record over that kind's runnable ids, so the table is
  // total: a runnable provider with neither a probe nor a stated reason fails typecheck,
  // and so does a key that is not a runnable id of its kind.
} satisfies {
  readonly stt: Readonly<Record<RunnableSttProviderId, ProbeEntry>>;
  readonly llm: Readonly<Record<RunnableLlmProviderId, ProbeEntry>>;
  readonly tts: Readonly<Record<RunnableTtsProviderId, ProbeEntry>>;
  readonly telephony: Readonly<Record<RunnableTelephonyProviderId, ProbeEntry>>;
  readonly knowledge: Readonly<Record<RunnableKnowledgeProviderId, ProbeEntry>>;
  readonly search: Readonly<Record<RunnableSearchProviderId, ProbeEntry>>;
  readonly calendar: Readonly<Record<RunnableCalendarProviderId, ProbeEntry>>;
};

/**
 * Why a provider that is not runnable cannot be tested, written for the user rather
 * than for us. A runnable provider with no probe states its reason in the table above.
 *
 * Each says what would be needed and what happens meanwhile, so "not testable" does
 * not read as "we forgot".
 */
const unsupportedReasons = {
  polly:
    "Amazon requires request signing that Bulbula does not perform outside a call. The credentials are stored and will be used on the next call.",
  sip: "A SIP trunk is negotiated when a call is dialled, so there is nothing to test in advance.",
  // A partial record over the catalogue's ids, so a typo'd or removed id is a compile
  // error rather than a reason that silently stops matching. `satisfies` keeps the
  // literal keys visible while checking every value is a string.
} satisfies Partial<Readonly<Record<ProviderId, string>>>;

/** The fallback explanation, for a provider with no probe and no specific reason. */
const GENERIC_UNSUPPORTED_REASON =
  "Bulbula cannot test this provider yet. The credentials are stored and will be used on the next call.";

/**
 * The two tables above, as maps keyed for lookup by values that arrive as strings.
 *
 * Derived rather than declared, and the reason is worth stating. The probe table is
 * checked against records over the catalogue's runnable ids, which makes it total: a
 * runnable provider with no entry, or a typo'd id, is a compile error rather than a
 * probe that silently never runs. The cost is that its literal type cannot be indexed
 * by an arbitrary `string`, and a provider id reaching this module has come from a
 * database row or a form.
 *
 * A `Map` resolves both wants: the literals stay narrow and checked, while lookup
 * takes a `string` and returns `undefined` for anything absent. The alternative is an
 * index-signature annotation on the literal, which throws away the key checking, or a
 * type assertion, which throws away rather more.
 *
 * Keyed `kind:id` because `deepgram` and `openai` each appear under more than one
 * kind and their probes are chosen per kind. Only probes go in; a table entry that
 * states a reason goes into the reasons map instead.
 */
const probeByKindAndId: ReadonlyMap<string, Probe> = new Map(
  providerKinds.flatMap((kind) =>
    Object.entries(probes[kind]).flatMap(([id, entry]): readonly (readonly [string, Probe])[] =>
      "unsupported" in entry ? [] : [[`${kind}:${id}`, entry]],
    ),
  ),
);

const reasonByProviderId: ReadonlyMap<string, string> = new Map([
  ...Object.entries(unsupportedReasons),
  ...providerKinds.flatMap((kind) =>
    Object.entries(probes[kind]).flatMap(([id, entry]): readonly (readonly [string, string])[] =>
      "unsupported" in entry ? [[id, entry.unsupported]] : [],
    ),
  ),
]);

/**
 * Tests one workspace's credential for one provider.
 *
 * The credentials arrive already decrypted, so nothing here touches ciphertext or
 * the master key.
 *
 * Every message this can produce is safe to show a user and safe to store in
 * `lastErrorMessage`: the adapters and `providerFetch` build them from a status code
 * and a truncated response body, never from a request header. No branch puts a
 * credential in the return value, which is what lets the caller persist the message
 * without inspecting it.
 */
export async function verifyCredentials(params: {
  readonly providerId: string;
  readonly kind: ProviderKind;
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<VerificationOutcome>> {
  const probe = probeByKindAndId.get(`${params.kind}:${params.providerId}`);

  if (probe === undefined) {
    return ok({
      status: "unsupported",
      reason: reasonByProviderId.get(params.providerId) ?? GENERIC_UNSUPPORTED_REASON,
    });
  }

  // Reading an optional property yields `AbortSignal | undefined`, which is exactly
  // what `Probe` declares, so this needs no conditional construction.
  const result = await probe({ credentials: params.credentials, signal: params.signal });

  if (!result.ok) return result;
  return ok({ status: "verified" });
}

/**
 * Whether a provider can be tested at all.
 *
 * For a UI deciding whether to offer the button. Cheaper than running a probe to
 * find out, and it means the button is absent rather than present and permanently
 * inconclusive.
 */
export function canVerify(kind: ProviderKind, providerId: string): boolean {
  return probeByKindAndId.has(`${kind}:${providerId}`);
}

/** Why a provider the UI knows it cannot test is not testable. */
export function verificationUnavailableReason(providerId: string): string {
  return reasonByProviderId.get(providerId) ?? GENERIC_UNSUPPORTED_REASON;
}

/** The failure for a request to test a provider that is not connected. */
export function notConnectedError(providerId: string): AppError {
  return appError(
    "credential_missing",
    `${providerId} is not connected yet, so there is nothing to test.`,
    { details: { provider: providerId }, retryable: false },
  );
}
