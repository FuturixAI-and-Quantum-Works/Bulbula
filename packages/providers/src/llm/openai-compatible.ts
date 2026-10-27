import { appError, err, ok, type LlmConfig, type Result } from "@voxai/core";
import { requireCredential } from "../http";
import { endpointProbe, probeRequest, type CredentialProbe } from "../probe";
import type { Credentials } from "../types";
import type { ChatCompletionsEndpoint, ChatCompletionsSpec } from "./openai";

/**
 * Every provider Bulbula reaches through OpenAI's Chat Completions wire format.
 *
 * One table so the adapter registry and the credential probes below read the same base
 * URL and the same auth header. Each URL was checked against the vendor's
 * documentation, and each verify path was confirmed to answer 401 or 403 without a key,
 * which is what makes it a real test of one.
 */

export type OpenAiCompatibleProvider = ChatCompletionsSpec & {
  /**
   * A free, authenticated `GET` under the base URL, for testing a credential.
   * `/models` everywhere except OpenRouter, which serves its model list to anyone.
   */
  readonly verifyPath: string;
};

function trimTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

/** A hosted provider with a fixed base URL and a required bearer key. */
function hosted(params: {
  readonly providerId: string;
  readonly baseUrl: string;
  readonly requestsStreamUsage?: boolean;
  readonly verifyPath?: string;
  readonly reasoningEffort?: ChatCompletionsSpec["reasoningEffort"];
}): OpenAiCompatibleProvider {
  return {
    providerId: params.providerId,
    requestsStreamUsage: params.requestsStreamUsage ?? true,
    verifyPath: params.verifyPath ?? "/models",
    reasoningEffort: params.reasoningEffort,
    endpoint: (credentials) => {
      const apiKey = requireCredential(credentials, params.providerId, "apiKey");
      if (!apiKey.ok) return apiKey;
      return ok({
        baseUrl: params.baseUrl,
        headers: { authorization: `Bearer ${apiKey.value}` },
      });
    },
  };
}

/**
 * A server the user runs or chose themselves: Ollama, vLLM, LM Studio, a proxy.
 *
 * The key is optional because a local Ollama or LM Studio has none, so the header is
 * sent only when there is one to send.
 */
function customEndpoint(credentials: Credentials): Result<ChatCompletionsEndpoint> {
  const baseUrl = requireCredential(credentials, "custom", "baseUrl");
  if (!baseUrl.ok) return baseUrl;

  if (!URL.canParse(baseUrl.value) || !/^https?:$/.test(new URL(baseUrl.value).protocol)) {
    return err(
      appError("credential_missing", "The base URL must be an http or https address.", {
        details: { provider: "custom", field: "baseUrl" },
        retryable: false,
      }),
    );
  }

  const apiKey = credentials["apiKey"];
  return ok({
    baseUrl: trimTrailingSlashes(baseUrl.value),
    headers: apiKey === undefined || apiKey === "" ? {} : { authorization: `Bearer ${apiKey}` },
  });
}

/**
 * Azure OpenAI through its v1 API.
 *
 * v1 rather than the dated `/openai/deployments/{name}` path: it takes the deployment
 * name as the request's `model`, so one stored credential serves every deployment on
 * the resource and each agent names its own. The `api-key` header, not a bearer
 * token, because that is what an Azure resource key authenticates with.
 *
 * No `api-version` query: v1 routes to the latest GA version without one, and the
 * dated versions the old API took do not apply to it. A credential saved before the
 * split may still carry an `apiVersion` field, which is ignored for that reason.
 *
 * A pasted endpoint is accepted with or without the `/openai/v1` suffix, since the
 * Azure portal shows both forms.
 */
function azureEndpoint(credentials: Credentials): Result<ChatCompletionsEndpoint> {
  const apiKey = requireCredential(credentials, "azure-openai", "apiKey");
  if (!apiKey.ok) return apiKey;
  const endpoint = requireCredential(credentials, "azure-openai", "endpoint");
  if (!endpoint.ok) return endpoint;

  const resource = trimTrailingSlashes(endpoint.value).replace(/\/openai(\/v1)?$/, "");
  return ok({ baseUrl: `${resource}/openai/v1`, headers: { "api-key": apiKey.value } });
}

/**
 * Sarvam's `reasoning_effort` for the agent's setting.
 *
 * Sarvam reasons at `medium` unless the field is null, and its reasoning tokens count
 * against `max_tokens`. At the default ceiling of 250 a reply could spend every token
 * thinking and come back empty, so the caller heard silence. Off unless the agent asks,
 * as with Anthropic's thinking. Sarvam accepts `low`, `high` and `max`, and `medium` is
 * its default, so `medium` leaves the field out.
 */
export function sarvamReasoningEffort(
  effort: LlmConfig["reasoningEffort"],
): string | null | undefined {
  switch (effort) {
    case undefined:
    case "none":
      return null;
    case "minimal":
    case "low":
      return "low";
    case "medium":
      return undefined;
    case "high":
      return "high";
  }
}

export const openAiCompatibleProviders = {
  openai: hosted({ providerId: "openai", baseUrl: "https://api.openai.com/v1" }),
  groq: hosted({ providerId: "groq", baseUrl: "https://api.groq.com/openai/v1" }),
  openrouter: hosted({
    providerId: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    verifyPath: "/key",
  }),
  deepseek: hosted({ providerId: "deepseek", baseUrl: "https://api.deepseek.com" }),
  together: hosted({ providerId: "together", baseUrl: "https://api.together.ai/v1" }),
  fireworks: hosted({ providerId: "fireworks", baseUrl: "https://api.fireworks.ai/inference/v1" }),
  cerebras: hosted({ providerId: "cerebras", baseUrl: "https://api.cerebras.ai/v1" }),
  xai: hosted({ providerId: "xai", baseUrl: "https://api.x.ai/v1" }),
  mistral: hosted({
    providerId: "mistral",
    baseUrl: "https://api.mistral.ai/v1",
    requestsStreamUsage: false,
  }),
  // No `stream_options`: Sarvam's reference does not list the field. Sarvam has no
  // `/models` list either, so `sarvamCredentialProbe` sends a one-token completion here.
  sarvam: hosted({
    providerId: "sarvam",
    baseUrl: "https://api.sarvam.ai/v1",
    requestsStreamUsage: false,
    verifyPath: "/chat/completions",
    reasoningEffort: sarvamReasoningEffort,
  }),
  "azure-openai": {
    providerId: "azure-openai",
    requestsStreamUsage: true,
    verifyPath: "/models",
    endpoint: azureEndpoint,
  },
  custom: {
    providerId: "custom",
    // Ollama documents support for it, and vLLM implements OpenAI's request schema.
    requestsStreamUsage: true,
    verifyPath: "/models",
    endpoint: customEndpoint,
  },
} as const satisfies Readonly<Record<string, OpenAiCompatibleProvider>>;

/**
 * A credential probe for any provider that speaks Chat Completions.
 *
 * Built from the same spec the adapter uses, so the probe cannot test a different URL
 * or header from the one a call will use. For a keyless custom server the request goes
 * out unauthenticated, which makes it a reachability check: it passes when the server
 * answers its models list, and fails when the server is down or wants a key.
 */
export function chatCompletionsCredentialProbe(
  provider: OpenAiCompatibleProvider,
): CredentialProbe {
  return endpointProbe({
    providerId: provider.providerId,
    endpoint: provider.endpoint,
    path: provider.verifyPath,
  });
}

/**
 * Sarvam, for transcription, the LLM and synthesis, which share one key.
 *
 * The one probe that is not a free `GET`. Sarvam documents no list, account or token
 * endpoint, so the cheapest request that makes it authenticate the key is a chat
 * completion capped at one token.
 */
export const sarvamCredentialProbe: CredentialProbe = async ({ credentials, signal }) => {
  const sarvam = openAiCompatibleProviders.sarvam;
  const endpoint = sarvam.endpoint(credentials);
  if (!endpoint.ok) return endpoint;

  return probeRequest({
    url: `${endpoint.value.baseUrl}${sarvam.verifyPath}`,
    method: "POST",
    headers: { ...endpoint.value.headers, "content-type": "application/json" },
    body: JSON.stringify({
      model: "sarvam-105b-conversations",
      messages: [{ role: "user", content: "Hi" }],
      max_tokens: 1,
    }),
    providerId: sarvam.providerId,
    signal,
  });
};
