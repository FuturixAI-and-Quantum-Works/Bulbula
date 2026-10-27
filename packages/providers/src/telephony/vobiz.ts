import { createHmac, timingSafeEqual } from "node:crypto";
import { appError, err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { providerFetch } from "../http";
import type { Credentials } from "../types";
import { forbiddenWebhook, plivoFamily, type AccountAuth, type PlivoDialect } from "./plivo-family";
import type { CarrierNumber, TelephonyAdapter } from "./types";
import {
  anySignatureMatches,
  fetchParsed,
  maxListedNumbers,
  providerRequest,
  readHeader,
  unsupportedOperation,
} from "./wire";

/**
 * Vobiz: an Indian carrier running Plivo's voice API under its own address.
 *
 * Checked against https://www.vobiz.ai/docs and its OpenAPI document on 2026-10-25. The
 * call, transfer, recording and stream APIs are Plivo's, so the shared `plivo-family.ts`
 * does the work. What is Vobiz's own:
 *
 * **Header auth.** `X-Auth-ID` and `X-Auth-Token` on every request, not basic auth.
 *
 * **A simpler signature.** V3 is an HMAC of the URL without its query, a `.` and the nonce,
 * and never covers the body. Vobiz only signs a callback when credentials are configured
 * on its URL, which nothing documents how to do, so every callback URL Bulbula hands Vobiz
 * also carries `vt`, a token derived from the workspace's auth token. A callback is
 * accepted when either proof holds and refused when neither does.
 *
 * **Numbers.** Listed from `/numbers` by page, and routed to an application with
 * `POST /numbers/{number}/application`.
 */

const providerId = "vobiz";

/** The query parameter carrying the callback token. */
const tokenParameter = "vt";

/**
 * The token proving a callback came from the carrier Bulbula gave its URL to: an HMAC of the
 * account id under the account's own auth token, so only Vobiz, Bulbula and the account
 * holder can make it, and rotating the token invalidates every old URL.
 */
export function vobizWebhookToken(auth: AccountAuth): string {
  return createHmac("sha256", auth.authToken)
    .update(`voxai-webhook:${auth.authId}`, "utf8")
    .digest("base64url");
}

function sameText(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A Vobiz signature: HMAC-SHA256 of the URL without its query, a separator and the nonce. */
export function vobizSignature(
  url: string,
  nonce: string,
  authToken: string,
  separator: "." | "",
): string {
  const parsed = new URL(url);
  return createHmac("sha256", authToken)
    .update(`${parsed.origin}${parsed.pathname}${separator}${nonce}`, "utf8")
    .digest("base64");
}

/** Whether one version of Vobiz's signature headers verifies, with either account's token. */
function signatureMatches(
  headers: Readonly<Record<string, string>>,
  url: string,
  authToken: string,
  version: "V3" | "V2",
): boolean {
  const nonce = readHeader(headers, `X-Vobiz-Signature-${version}-Nonce`);
  if (nonce === undefined) return false;
  const expected = vobizSignature(url, nonce, authToken, version === "V3" ? "." : "");
  return [
    readHeader(headers, `X-Vobiz-Signature-${version}`),
    readHeader(headers, `X-Vobiz-Signature-MA-${version}`),
  ].some((header) => header !== undefined && anySignatureMatches(expected, header));
}

const vobizDialect: PlivoDialect = {
  providerId,
  name: "Vobiz",
  apiBase: "https://api.vobiz.ai/api/v1/Account",
  authHeaders: (auth) => ({ "X-Auth-ID": auth.authId, "X-Auth-Token": auth.authToken }),
  isRecordingHost: (hostname) => hostname === "vobiz.ai" || hostname.endsWith(".vobiz.ai"),
  recordingAuthorization: (auth) => ({
    kind: "headers",
    headers: { "X-Auth-ID": auth.authId, "X-Auth-Token": auth.authToken },
  }),
  verifyWebhook: ({ headers, url, auth }) => {
    const token = new URL(url).searchParams.get(tokenParameter);
    if (token !== null && sameText(token, vobizWebhookToken(auth))) return ok(undefined);
    if (signatureMatches(headers, url, auth.authToken, "V3")) return ok(undefined);
    if (signatureMatches(headers, url, auth.authToken, "V2")) return ok(undefined);
    return forbiddenWebhook(
      vobizDialect,
      "This Vobiz callback carries neither a valid signature nor Bulbula's callback token.",
    );
  },
  callbackUrl: (url, auth) => {
    const withToken = new URL(url);
    withToken.searchParams.set(tokenParameter, vobizWebhookToken(auth));
    return withToken.toString();
  },
  playAudioCarriesStreamId: true,
  accountUrlHasTrailingSlash: false,
};

const vobiz = plivoFamily(vobizDialect);

export const vobizCredentialProbe = vobiz.credentialProbe;

// --------------------------------------------------------------------- numbers

/** Vobiz's page size for `/numbers`, which pages by `page` and `per_page`. */
const numbersPerPage = 25;

const numbersPageSchema = z.object({
  items: z
    .array(
      z.object({
        e164: z.string().min(1),
        capabilities: z
          .object({ voice: z.boolean().optional(), sms: z.boolean().optional() })
          .optional(),
        application_id: z.union([z.string(), z.number()]).transform(String).nullish(),
        voice_enabled: z.boolean().optional(),
        status: z.string().optional(),
      }),
    )
    .default([]),
  total: z.number().int().min(0).optional(),
});

type VobizNumber = z.output<typeof numbersPageSchema>["items"][number];

async function fetchNumbers(
  auth: AccountAuth,
  signal: AbortSignal | undefined,
): Promise<Result<VobizNumber[]>> {
  const numbers: VobizNumber[] = [];
  for (let page = 1; numbers.length < maxListedNumbers; page += 1) {
    // eslint-disable-next-line no-await-in-loop -- the next page exists only if this one was full
    const fetched = await fetchParsed(
      numbersPageSchema,
      providerRequest(
        {
          url: vobiz.accountPath(auth, `numbers?page=${page}&per_page=${numbersPerPage}`),
          headers: vobiz.jsonHeaders(auth),
          providerId,
        },
        signal,
      ),
      "the account's phone numbers",
    );
    if (!fetched.ok) return fetched;
    numbers.push(...fetched.value.items);
    const total = fetched.value.total;
    const isLast =
      fetched.value.items.length < numbersPerPage ||
      (total !== undefined && numbers.length >= total);
    if (isLast) break;
  }
  return ok(numbers.slice(0, maxListedNumbers));
}

async function listNumbers(params: {
  readonly credentials: Credentials;
  readonly signal?: AbortSignal;
}): Promise<Result<readonly CarrierNumber[]>> {
  const auth = vobiz.readAuth(params.credentials);
  if (!auth.ok) return auth;

  const numbers = await fetchNumbers(auth.value, params.signal);
  if (!numbers.ok) return numbers;

  const answerUrls = new Map<string, string | null>();
  if (
    numbers.value.some(
      (entry) => entry.application_id !== undefined && entry.application_id !== null,
    )
  ) {
    const applications = await vobiz.listApplications(auth.value, params.signal);
    if (!applications.ok) return applications;
    for (const application of applications.value) {
      answerUrls.set(application.app_id, application.answer_url ?? null);
    }
  }

  return ok(
    numbers.value.map((entry) => {
      const phoneNumber = entry.e164.startsWith("+") ? entry.e164 : `+${entry.e164}`;
      const applicationId = entry.application_id ?? null;
      const answerUrl = applicationId === null ? null : (answerUrls.get(applicationId) ?? null);
      return {
        phoneNumber,
        // Vobiz's number endpoints take the E.164 number, URL-encoded.
        providerNumberId: phoneNumber,
        label: null,
        capabilities: {
          voice: entry.capabilities?.voice ?? entry.voice_enabled ?? true,
          sms: entry.capabilities?.sms ?? false,
        },
        inboundUrl: answerUrl === null || answerUrl === "" ? null : answerUrl,
        onTrunk: false,
      };
    }),
  );
}

/**
 * Routes a number's incoming calls to the engine, through an application whose
 * `answer_url` is the engine's. Re-attaching overwrites the old binding, per Vobiz's docs.
 */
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
        "Bulbula cannot unlink a Vobiz number from its application. Change it in the Vobiz console.",
      ),
    );
  }

  const auth = vobiz.readAuth(params.credentials);
  if (!auth.ok) return auth;

  const digits = params.providerNumberId.replace(/^\+/, "");
  if (digits === "") {
    return err(
      appError("invalid_input", "A Vobiz number is required to route it.", {
        details: { provider: providerId },
        retryable: false,
      }),
    );
  }

  const applicationId = await vobiz.applicationFor(auth.value, params.url, params.signal);
  if (!applicationId.ok) return applicationId;

  const response = await providerFetch(
    providerRequest(
      {
        url: vobiz.accountPath(
          auth.value,
          `numbers/${encodeURIComponent(`+${digits}`)}/application`,
        ),
        method: "POST",
        headers: vobiz.jsonHeaders(auth.value),
        body: JSON.stringify({ application_id: applicationId.value }),
        providerId,
      },
      params.signal,
    ),
  );
  return response.ok ? ok(undefined) : err(response.error);
}

export const vobizAdapter: TelephonyAdapter = {
  ...vobiz.adapterBase,
  listNumbers,
  setInboundUrl,
};
