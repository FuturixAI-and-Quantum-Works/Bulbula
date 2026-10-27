import { createHmac } from "node:crypto";
import { appError, err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetch } from "../http";
import type { Credentials } from "../types";
import {
  familyNumberToE164,
  familyPageSize,
  familyTransferXml,
  fetchAllPages,
  forbiddenWebhook,
  plivoFamily,
  type PlivoDialect,
} from "./plivo-family";
import type { CarrierNumber, TelephonyAdapter } from "./types";
import {
  anySignatureMatches,
  basicAuthHeader,
  fetchParsed,
  groupedFormParams,
  providerRequest,
  readHeader,
  unsupportedOperation,
} from "./wire";

export { ignoredFrame } from "./plivo-family";

/**
 * Plivo: the original of the dialect `plivo-family.ts` implements, with basic auth, its V3
 * signature over the URL, the form body and a nonce, and number routing through a number's
 * `app_id`.
 */

const providerId = "plivo";

/**
 * Rebuilds Plivo's V3 signature.
 *
 * The algorithm is not what Plivo's own protocol reference suggests — that page's sample
 * signs `"GET " + uri + nonce` and would reject every valid POST. This follows Plivo's
 * SDK, which is the implementation their servers agree with:
 *
 * 1. Strip the URL to scheme, host and path, discarding the query string.
 * 2. Re-append the query parameters, sorted by key, as a real `?k=v&k=v` string.
 * 3. On a POST that has form parameters, append a literal `.`, then every form parameter
 *    as key immediately followed by value, no delimiters, sorted by key. A POST with no
 *    form parameters skips both, degenerating to the GET form.
 * 4. Append a literal `.` and the nonce.
 * 5. HMAC-SHA256 with the auth token, base64 the digest.
 *
 * The two `.` separators and the difference between GET and POST are the parts that are
 * easy to get wrong, and each produces a mismatch with no diagnostic beyond `forbidden`.
 * The tests build this string from these steps independently rather than calling this
 * function.
 */
export function plivoV3Signature(
  method: string,
  url: string,
  rawBody: string,
  nonce: string,
  authToken: string,
): string {
  const parsed = new URL(url);

  const queryEntries = [...parsed.searchParams.entries()].toSorted(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );

  let signed = `${parsed.origin}${parsed.pathname}`;

  const formParams = method.toUpperCase() === "GET" ? [] : groupedFormParams(rawBody);
  const hasFormParams = formParams.length > 0;

  if (queryEntries.length > 0 || hasFormParams) {
    signed += `?${queryEntries.map(([key, value]) => `${key}=${value}`).join("&")}`;
  }
  if (hasFormParams) {
    signed += ".";
    for (const [key, values] of formParams) {
      // Repeated keys contribute every value, sorted, with the key before each — and are
      // not deduplicated here, unlike Twilio's scheme.
      for (const value of [...values].toSorted((left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      )) {
        signed += key + value;
      }
    }
  }

  signed += `.${nonce}`;

  return createHmac("sha256", authToken).update(signed, "utf8").digest("base64");
}

const plivoDialect: PlivoDialect = {
  providerId,
  name: "Plivo",
  apiBase: "https://api.plivo.com/v1/Account",
  authHeaders: (auth) => ({ Authorization: basicAuthHeader(auth.authId, auth.authToken) }),
  // Plivo serves recordings from its own hosts (`media.plivo.com`), behind basic auth.
  isRecordingHost: (hostname) => hostname.endsWith(".plivo.com"),
  recordingAuthorization: (auth) => ({
    kind: "header",
    authorization: basicAuthHeader(auth.authId, auth.authToken),
  }),
  /**
   * Both signature headers are accepted. `X-Plivo-Signature-V3` is signed with the token of
   * the account or subaccount the call belongs to, and `X-Plivo-Signature-Ma-V3` always with
   * the main account's, so main-account credentials for subaccount traffic can only verify
   * the second. Each header may carry several comma-separated signatures, one per active
   * token, so a rotation does not break webhooks mid-flight.
   */
  verifyWebhook: ({ headers, url, rawBody, auth }) => {
    const nonce = readHeader(headers, "X-Plivo-Signature-V3-Nonce");
    if (nonce === undefined) {
      return forbiddenWebhook(
        plivoDialect,
        "This request is missing its X-Plivo-Signature-V3-Nonce header.",
      );
    }
    const candidates = [
      readHeader(headers, "X-Plivo-Signature-V3"),
      readHeader(headers, "X-Plivo-Signature-Ma-V3"),
    ].filter((value): value is string => value !== undefined);
    if (candidates.length === 0) {
      return forbiddenWebhook(
        plivoDialect,
        "This request is missing its X-Plivo-Signature-V3 header.",
      );
    }
    // Every callback registered is a POST, and the signature covers its form body.
    const expected = plivoV3Signature("POST", url, rawBody, nonce, auth.authToken);
    return candidates.some((header) => anySignatureMatches(expected, header))
      ? ok(undefined)
      : forbiddenWebhook(plivoDialect, "The Plivo V3 signature does not match this request.");
  },
  callbackUrl: (url) => url,
  playAudioCarriesStreamId: false,
  accountUrlHasTrailingSlash: true,
};

const plivo = plivoFamily(plivoDialect);

export const plivoCredentialProbe = plivo.credentialProbe;

/** The XML a transfer redirect is answered with. See `familyTransferXml`. */
export const plivoTransferXml = familyTransferXml;

/** One Plivo media frame; see `plivoFamily`'s `parseFrame`. */
export const parsePlivoFrame = plivo.parseFrame;

/** A Plivo number as E.164. A SIP URI is returned as it came. */
export const plivoNumberToE164 = familyNumberToE164;

// --------------------------------------------------------------------- numbers

/*
  https://www.plivo.com/docs/numbers/api/account-phone-number

  Plivo routes a number through an Application: the number carries an `app_id`, and the
  application's `answer_url` is where its incoming calls go. Clearing is unsupported: the
  docs say nothing about unassigning an application, so Bulbula does not guess at it.
*/

const numbersPageSchema = z.object({
  meta: z.object({ next: z.string().nullish() }).optional(),
  objects: z.array(
    z.object({
      number: z.string().min(1),
      alias: z.string().nullish(),
      /** A URI such as `/v1/Account/MA.../Application/12345/`, or null. */
      application: z.string().nullish(),
      voice_enabled: z.boolean().optional(),
      sms_enabled: z.boolean().optional(),
    }),
  ),
});

function applicationIdFromUri(uri: string | null | undefined): string | null {
  if (uri === undefined || uri === null) return null;
  return /\/Application\/([^/]+)\/?$/.exec(uri)?.[1] ?? null;
}

async function listNumbers(params: {
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<readonly CarrierNumber[]>> {
  const auth = plivo.readAuth(params.credentials);
  if (!auth.ok) return auth;

  const numbers = await fetchAllPages((offset) =>
    fetchParsed(
      numbersPageSchema,
      providerRequest(
        {
          url: plivo.accountPath(auth.value, `Number/?limit=${familyPageSize}&offset=${offset}`),
          headers: plivo.jsonHeaders(auth.value),
          providerId,
        },
        params.signal,
      ),
      "the account's phone numbers",
    ),
  );
  if (!numbers.ok) return numbers;

  const answerUrls = new Map<string, string | null>();
  if (numbers.value.some((entry) => applicationIdFromUri(entry.application) !== null)) {
    const applications = await plivo.listApplications(auth.value, params.signal);
    if (!applications.ok) return applications;
    for (const application of applications.value) {
      answerUrls.set(application.app_id, application.answer_url ?? null);
    }
  }

  return ok(
    numbers.value.map((entry) => {
      const bare = entry.number.replace(/^\+/, "");
      const applicationId = applicationIdFromUri(entry.application);
      const answerUrl = applicationId === null ? null : (answerUrls.get(applicationId) ?? null);
      return {
        phoneNumber: `+${bare}`,
        // Plivo's number endpoints are keyed by the number itself, without its `+`.
        providerNumberId: bare,
        label:
          entry.alias === undefined || entry.alias === null || entry.alias === ""
            ? null
            : entry.alias,
        capabilities: { voice: entry.voice_enabled ?? true, sms: entry.sms_enabled ?? false },
        inboundUrl: answerUrl === null || answerUrl === "" ? null : answerUrl,
        onTrunk: false,
      };
    }),
  );
}

async function setInboundUrl(params: {
  readonly credentials: Credentials;
  readonly providerNumberId: string;
  readonly url: string | null;
  readonly signal?: AbortSignal;
}): Promise<Result<void>> {
  if (params.url === null) {
    return err(
      unsupportedOperation(
        providerId,
        "Plivo has no documented way to unlink a number from its application. Change it in the Plivo console.",
      ),
    );
  }

  const auth = plivo.readAuth(params.credentials);
  if (!auth.ok) return auth;

  const bare = params.providerNumberId.replace(/^\+/, "");
  if (bare === "") {
    return err(
      appError("invalid_input", "A Plivo number is required to route it.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const applicationId = await plivo.applicationFor(auth.value, params.url, params.signal);
  if (!applicationId.ok) return applicationId;

  const response = await providerFetch(
    providerRequest(
      {
        url: plivo.accountPath(auth.value, `Number/${encodeURIComponent(bare)}/`),
        method: "POST",
        headers: plivo.jsonHeaders(auth.value),
        body: JSON.stringify({ app_id: applicationId.value }),
        providerId,
      },
      params.signal,
    ),
  );
  return response.ok ? ok(undefined) : err(response.error);
}

export const plivoAdapter: TelephonyAdapter = {
  ...plivo.adapterBase,
  listNumbers,
  setInboundUrl,
};
