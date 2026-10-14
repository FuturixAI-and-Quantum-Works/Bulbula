import {
  appError,
  ok,
  providerKinds,
  type AppError,
  type ProviderKind,
  type Result,
  type RunnableLlmProviderId,
  type RunnableSttProviderId,
  type RunnableTelephonyProviderId,
  type RunnableTtsProviderId,
} from "@voxai/core";
import { azureCredentials } from "./azure-speech";
import { requireCredential } from "./http";
import { endpointProbe, probeRequest, type CredentialProbe as Probe } from "./probe";
import {
  openAiCompatibleProviders as compatible,
  type OpenAiCompatibleProvider,
} from "./llm/openai-compatible";
import { probeGoogleSpeech } from "./stt/google";
import { exotelAccountUrl, exotelApiHost, exotelWebhookSecret } from "./telephony/exotel";
import { cartesiaRestEndpoint } from "./tts/cartesia";
import { googleSynthesizerAdapter } from "./tts/google";
import { vonageAuthorization } from "./telephony/vonage";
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

/**
 * HTTP Basic, for the telephony providers that use it.
 *
 * `Buffer` rather than `btoa`, which mangles anything outside Latin-1. An auth token
 * is ASCII today, but if that ever changes the failure mode here is a corrupted
 * header rather than an exception.
 */
function basicAuth(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

/**
 * A probe for any provider that speaks Chat Completions.
 *
 * Built from the same spec the adapter uses, so the probe cannot test a different URL
 * or header from the one a call will use. For a keyless custom server the request goes
 * out unauthenticated, which makes it a reachability check: it passes when the server
 * answers its models list, and fails when the server is down or wants a key.
 */
function chatCompletionsProbe(provider: OpenAiCompatibleProvider): Probe {
  return endpointProbe({
    providerId: provider.providerId,
    endpoint: provider.endpoint,
    path: provider.verifyPath,
  });
}

const openAiProbe = chatCompletionsProbe(compatible.openai);

/**
 * Deepgram, for both transcription and Aura synthesis.
 *
 * One probe for both kinds because a Deepgram key is one key: the registry lists the
 * provider under `stt` and `tts`, but the credential and the account behind it are
 * the same. `/v1/projects` is the cheapest thing that key can reach.
 */
const deepgramProbe: Probe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, "deepgram", "apiKey");
  if (!apiKey.ok) return apiKey;

  return probeRequest({
    url: "https://api.deepgram.com/v1/projects",
    // Deepgram's own scheme name, not `Bearer`. It answers 401 to a bearer token
    // carrying a perfectly valid key.
    headers: { Authorization: `Token ${apiKey.value}` },
    providerId: "deepgram",
    signal,
  });
};

const elevenLabsProbe: Probe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, "elevenlabs", "apiKey");
  if (!apiKey.ok) return apiKey;

  return probeRequest({
    url: "https://api.elevenlabs.io/v1/user",
    headers: { "xi-api-key": apiKey.value },
    providerId: "elevenlabs",
    signal,
  });
};

/**
 * Gemini, for both the LLM and the live transcription path.
 *
 * `x-goog-api-key` rather than the `?key=` query parameter every Gemini example
 * uses, for the reason at the top of this file.
 */
function geminiProbe(providerId: string): Probe {
  return async ({ credentials, signal }) => {
    const apiKey = requireCredential(credentials, providerId, "apiKey");
    if (!apiKey.ok) return apiKey;

    return probeRequest({
      url: "https://generativelanguage.googleapis.com/v1beta/models",
      headers: { "x-goog-api-key": apiKey.value },
      providerId,
      signal,
    });
  };
}

const anthropicProbe: Probe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, "anthropic", "apiKey");
  if (!apiKey.ok) return apiKey;

  return probeRequest({
    url: "https://api.anthropic.com/v1/models",
    headers: {
      "x-api-key": apiKey.value,
      // Required on every Anthropic request. Without it the API answers 400, and the
      // probe would report a bad key for a good one.
      "anthropic-version": "2023-06-01",
    },
    providerId: "anthropic",
    signal,
  });
};

/** Cartesia: the voice list, with the same headers `listVoices` sends. */
const cartesiaProbe: Probe = async ({ credentials, signal }) => {
  const endpoint = cartesiaRestEndpoint(credentials);
  if (!endpoint.ok) return endpoint;

  return probeRequest({
    url: `${endpoint.value.baseUrl}/voices`,
    headers: endpoint.value.headers,
    providerId: "cartesia",
    signal,
  });
};

const assemblyProbe: Probe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, "assembly", "apiKey");
  if (!apiKey.ok) return apiKey;

  return probeRequest({
    // `limit=1` because this returns transcript history and the probe wants the
    // status code, not the data.
    url: "https://api.assemblyai.com/v2/transcript?limit=1",
    headers: { authorization: apiKey.value },
    providerId: "assembly",
    signal,
  });
};

/**
 * Azure Speech, for both transcription and synthesis.
 *
 * The token endpoint is a `POST` with no body, which is Azure's design rather than
 * ours. It is free and region-scoped, so it also catches a valid key paired with the
 * wrong region — a misconfiguration that otherwise presents as calls failing in one
 * deployment and working in another.
 */
const azureSpeechProbe: Probe = async ({ credentials, signal }) => {
  const azure = azureCredentials(credentials);
  if (!azure.ok) return azure;

  return probeRequest({
    url: `https://${azure.value.region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`,
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": azure.value.apiKey },
    providerId: "azure-speech",
    signal,
  });
};

/**
 * Sarvam, for transcription, the LLM and synthesis, which share one key.
 *
 * The one probe here that is not a free `GET`. Sarvam documents no list, account or
 * token endpoint, so the cheapest request that makes it authenticate the key is a chat
 * completion capped at one token.
 */
const sarvamProbe: Probe = async ({ credentials, signal }) => {
  const endpoint = compatible.sarvam.endpoint(credentials);
  if (!endpoint.ok) return endpoint;

  return probeRequest({
    url: `${endpoint.value.baseUrl}${compatible.sarvam.verifyPath}`,
    method: "POST",
    headers: { ...endpoint.value.headers, "content-type": "application/json" },
    body: JSON.stringify({
      model: "sarvam-105b-conversations",
      messages: [{ role: "user", content: "Hi" }],
      max_tokens: 1,
    }),
    providerId: "sarvam",
    signal,
  });
};

/** Smallest, for both Pulse and Lightning: the voice list is free and needs the key. */
const smallestProbe: Probe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, "smallest", "apiKey");
  if (!apiKey.ok) return apiKey;

  return probeRequest({
    url: "https://api.smallest.ai/waves/v1/lightning-v3.1/get_voices",
    headers: { Authorization: `Bearer ${apiKey.value}` },
    providerId: "smallest",
    signal,
  });
};

/**
 * Listing voices is free and needs the account's Text-to-Speech access. The gRPC call
 * takes a timeout rather than a signal.
 */
const googleTextToSpeechProbe: Probe = async ({ credentials }) => {
  const voices = await googleSynthesizerAdapter.listVoices({ credentials });
  return voices.ok ? ok(undefined) : voices;
};

const twilioProbe: Probe = async ({ credentials, signal }) => {
  const accountSid = requireCredential(credentials, "twilio", "accountSid");
  if (!accountSid.ok) return accountSid;
  const authToken = requireCredential(credentials, "twilio", "authToken");
  if (!authToken.ok) return authToken;

  return probeRequest({
    // Fetching the account itself, which also proves the SID and the token belong
    // together rather than merely both being well formed.
    url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid.value)}.json`,
    headers: { Authorization: basicAuth(accountSid.value, authToken.value) },
    providerId: "twilio",
    signal,
  });
};

const plivoProbe: Probe = async ({ credentials, signal }) => {
  const authId = requireCredential(credentials, "plivo", "authId");
  if (!authId.ok) return authId;
  const authToken = requireCredential(credentials, "plivo", "authToken");
  if (!authToken.ok) return authToken;

  return probeRequest({
    url: `https://api.plivo.com/v1/Account/${encodeURIComponent(authId.value)}/`,
    headers: { Authorization: basicAuth(authId.value, authToken.value) },
    providerId: "plivo",
    signal,
  });
};

const telnyxProbe: Probe = async ({ credentials, signal }) => {
  const apiKey = requireCredential(credentials, "telnyx", "apiKey");
  if (!apiKey.ok) return apiKey;

  return probeRequest({
    // `page[size]=1`, percent-encoded: Telnyx pages its collections and one row is
    // enough to prove the key is accepted.
    url: "https://api.telnyx.com/v2/phone_numbers?page%5Bsize%5D=1",
    headers: { Authorization: `Bearer ${apiKey.value}` },
    providerId: "telnyx",
    signal,
  });
};

/**
 * Exotel: one page of the account's call log, through the same v1 API and host checks the
 * adapter dials with, so a subdomain the adapter would refuse fails here too. The webhook
 * secret is required as well, since no call can be verified without it, though only we
 * can check it; it is checked with the adapter's own minimum length, so a secret the
 * adapter refuses never shows as verified.
 */
const exotelProbe: Probe = async ({ credentials, signal }) => {
  const accountSid = requireCredential(credentials, "exotel", "accountSid");
  if (!accountSid.ok) return accountSid;
  const apiKey = requireCredential(credentials, "exotel", "apiKey");
  if (!apiKey.ok) return apiKey;
  const apiToken = requireCredential(credentials, "exotel", "apiToken");
  if (!apiToken.ok) return apiToken;
  const subdomain = requireCredential(credentials, "exotel", "subdomain");
  if (!subdomain.ok) return subdomain;
  const webhookSecret = exotelWebhookSecret(credentials);
  if (!webhookSecret.ok) return webhookSecret;
  const host = exotelApiHost(subdomain.value);
  if (!host.ok) return host;

  return probeRequest({
    url: exotelAccountUrl(
      { host: host.value, accountSid: accountSid.value },
      "Calls.json?PageSize=1",
    ),
    headers: { Authorization: basicAuth(apiKey.value, apiToken.value) },
    providerId: "exotel",
    signal,
  });
};

/**
 * Vonage: one page of the application's calls, authenticated with a JWT signed by the
 * private key. That proves the key parses, belongs to the application, and is accepted.
 * The signature secret is required too, though only an incoming webhook can test it.
 */
const vonageProbe: Probe = async ({ credentials, signal }) => {
  const signatureSecret = requireCredential(credentials, "vonage", "signatureSecret");
  if (!signatureSecret.ok) return signatureSecret;
  const authorization = vonageAuthorization(credentials);
  if (!authorization.ok) return authorization;

  return probeRequest({
    url: "https://api.nexmo.com/v1/calls?page_size=1",
    headers: { Authorization: authorization.value },
    providerId: "vonage",
    signal,
  });
};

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
    deepgram: deepgramProbe,
    openai: openAiProbe,
    elevenlabs: elevenLabsProbe,
    gemini: geminiProbe("gemini"),
    assembly: assemblyProbe,
    "azure-speech": azureSpeechProbe,
    sarvam: sarvamProbe,
    smallest: smallestProbe,
    google: ({ credentials }) => probeGoogleSpeech(credentials),
  },
  llm: {
    anthropic: anthropicProbe,
    google: geminiProbe("google"),
    openai: openAiProbe,
    groq: chatCompletionsProbe(compatible.groq),
    openrouter: chatCompletionsProbe(compatible.openrouter),
    deepseek: chatCompletionsProbe(compatible.deepseek),
    together: chatCompletionsProbe(compatible.together),
    fireworks: chatCompletionsProbe(compatible.fireworks),
    cerebras: chatCompletionsProbe(compatible.cerebras),
    xai: chatCompletionsProbe(compatible.xai),
    mistral: chatCompletionsProbe(compatible.mistral),
    sarvam: sarvamProbe,
    "azure-openai": chatCompletionsProbe(compatible["azure-openai"]),
    custom: chatCompletionsProbe(compatible.custom),
  },
  tts: {
    elevenlabs: elevenLabsProbe,
    cartesia: cartesiaProbe,
    deepgram: deepgramProbe,
    openai: openAiProbe,
    "azure-speech": azureSpeechProbe,
    sarvam: sarvamProbe,
    smallest: smallestProbe,
    google: googleTextToSpeechProbe,
  },
  telephony: {
    twilio: twilioProbe,
    plivo: plivoProbe,
    telnyx: telnyxProbe,
    exotel: exotelProbe,
    vonage: vonageProbe,
    web: {
      unsupported:
        "Browser calls use your VoxAI session rather than a provider key, so there is nothing to connect.",
    },
  },
  // Each kind is checked against a record over that kind's runnable ids, so the table is
  // total: a runnable provider with neither a probe nor a stated reason fails typecheck,
  // and so does a key that is not a runnable id of its kind.
} satisfies {
  readonly stt: Readonly<Record<RunnableSttProviderId, ProbeEntry>>;
  readonly llm: Readonly<Record<RunnableLlmProviderId, ProbeEntry>>;
  readonly tts: Readonly<Record<RunnableTtsProviderId, ProbeEntry>>;
  readonly telephony: Readonly<Record<RunnableTelephonyProviderId, ProbeEntry>>;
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
    "Amazon requires request signing that VoxAI does not perform outside a call. The credentials are stored and will be used on the next call.",
  sip: "A SIP trunk is negotiated when a call is dialled, so there is nothing to test in advance.",
  // `satisfies` keeps the literal keys visible rather than widening to
  // `Record<string, string>`, while still checking every value is a string.
} satisfies Readonly<Record<string, string>>;

/** The fallback explanation, for a provider with no probe and no specific reason. */
const GENERIC_UNSUPPORTED_REASON =
  "VoxAI cannot test this provider yet. The credentials are stored and will be used on the next call.";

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
      typeof entry === "function" ? [[`${kind}:${id}`, entry]] : [],
    ),
  ),
);

const reasonByProviderId: ReadonlyMap<string, string> = new Map([
  ...Object.entries(unsupportedReasons),
  ...providerKinds.flatMap((kind) =>
    Object.entries(probes[kind]).flatMap(([id, entry]): readonly (readonly [string, string])[] =>
      typeof entry === "function" ? [] : [[id, entry.unsupported]],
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
