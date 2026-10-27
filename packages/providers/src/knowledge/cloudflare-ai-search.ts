import { appError, err, ok, type Result } from "@voxai/core";
import { z } from "zod";
import { requireCredential } from "../http";
import { endpointProbe, type CredentialProbe, type RestEndpoint } from "../probe";
import type { Credentials } from "../types";
import { failedWithStatus, knowledgeRequest } from "./request";
import type {
  KnowledgeBackendOf,
  KnowledgeDocument,
  KnowledgePassage,
  KnowledgeStoreAdapter,
} from "./types";

/**
 * Cloudflare AI Search, writing to an instance's built-in storage through the Items API.
 *
 * Each source is one uploaded Markdown file named `<source id>.md`. Cloudflare chunks
 * and embeds it, so the worker's chunks are not sent and the passage count is unknown.
 *
 * ## One instance per knowledge base
 *
 * Searches are not filtered to a base. The retrieval filter that could do it is
 * `folder`, which Cloudflare derives from an object key's prefix, but the upload
 * reference says nothing about how a multipart filename becomes the key, so whether a
 * filename of `scope/id.md` yields a folder of `scope/` is unconfirmed. A filter on a
 * folder that never exists would return nothing, silently, for every search. So the
 * instance a base names must be dedicated to it, which the dashboard says where the
 * instance is entered.
 *
 * ## Replacing a file
 *
 * Keys are unique per data source (Items reference), so an upload under a key in use
 * either replaces the file or is refused; it cannot leave two. The reference does not
 * say which. `upsert` uploads, and on a 409 deletes the existing item and uploads again.
 * If Cloudflare is still removing it, the second upload fails as retryable and the job
 * tries again later.
 *
 * Title and origin go at the top of the file rather than in upload metadata. Custom
 * metadata has to be declared in the instance's schema first, which Bulbula cannot assume,
 * and text in the file is indexed whatever the schema says.
 */

const PROVIDER_ID = "cloudflare-ai-search";
const API_ROOT = "https://api.cloudflare.com/client/v4";

/** The most results one search returns, per the search reference. */
const MAX_SEARCH_RESULTS = 50;

/** Account ids are hex. Anything else would change the request path. */
const accountIdPattern = /^[A-Za-z0-9]+$/;

export function cloudflareAiSearchEndpoint(credentials: Credentials): Result<RestEndpoint> {
  const accountId = requireCredential(credentials, PROVIDER_ID, "accountId");
  if (!accountId.ok) return accountId;
  const apiToken = requireCredential(credentials, PROVIDER_ID, "apiToken");
  if (!apiToken.ok) return apiToken;

  const account = accountId.value.trim();
  if (!accountIdPattern.test(account)) {
    return err(
      appError(
        "credential_missing",
        "The Cloudflare account ID should be letters and digits only. Copy it again from the dashboard.",
        { details: { provider: PROVIDER_ID, field: "accountId" }, retryable: false },
      ),
    );
  }

  return ok({
    baseUrl: `${API_ROOT}/accounts/${account}/ai-search`,
    headers: { authorization: `Bearer ${apiToken.value}` },
  });
}

/**
 * One page of the account's AI Search namespaces. Free and read-only, and scoped to the
 * account, so a wrong account id fails the test as well as a wrong token. The token
 * verify endpoint would pass a good token paired with someone else's account id.
 */
export const cloudflareAiSearchCredentialProbe: CredentialProbe = endpointProbe({
  providerId: PROVIDER_ID,
  endpoint: cloudflareAiSearchEndpoint,
  path: "/namespaces?per_page=1",
});

const itemSchema = z.object({
  id: z.string(),
  key: z.string(),
  status: z.string(),
  error: z.string().nullish(),
});

const uploadResponseSchema = z.object({ result: itemSchema });

const listResponseSchema = z.object({ result: z.array(itemSchema) });

const acknowledgedSchema = z.unknown();

const searchResponseSchema = z.object({
  result: z.object({
    chunks: z.array(
      z.object({
        text: z.string(),
        score: z.number(),
      }),
    ),
  }),
});

type CloudflareBackend = KnowledgeBackendOf<"cloudflare-ai-search">;

function instanceUrl(endpoint: RestEndpoint, backend: CloudflareBackend): string {
  return `${endpoint.baseUrl}/namespaces/${backend.namespace}/instances/${backend.instance}`;
}

function itemKey(documentId: string): string {
  return `${documentId}.md`;
}

/** The uploaded file's text: the source's title and origin, then its content. */
function fileText(document: KnowledgeDocument): string {
  const header = document.title === undefined ? [] : [`# ${document.title}`, ""];
  return [...header, `Source: ${document.origin}`, "", document.text].join("\n");
}

async function upload(params: {
  readonly url: string;
  readonly endpoint: RestEndpoint;
  readonly document: KnowledgeDocument;
  readonly signal: AbortSignal | undefined;
}): Promise<Result<z.infer<typeof uploadResponseSchema>>> {
  const form = new FormData();
  form.append(
    "file",
    new File([fileText(params.document)], itemKey(params.document.id), { type: "text/markdown" }),
  );
  return knowledgeRequest(
    {
      url: `${params.url}/items`,
      method: "POST",
      headers: params.endpoint.headers,
      providerId: PROVIDER_ID,
      body: form,
      signal: params.signal,
    },
    uploadResponseSchema,
  );
}

/** Deletes every item stored under one key. An absent key, or an item already gone, is fine. */
async function deleteByKey(params: {
  readonly url: string;
  readonly endpoint: RestEndpoint;
  readonly key: string;
  readonly signal: AbortSignal | undefined;
}): Promise<Result<void>> {
  const query = new URLSearchParams({ key: params.key, source: "builtin" });
  const listed = await knowledgeRequest(
    {
      url: `${params.url}/items?${query.toString()}`,
      method: "GET",
      headers: params.endpoint.headers,
      providerId: PROVIDER_ID,
      signal: params.signal,
    },
    listResponseSchema,
  );
  if (!listed.ok) return listed;

  const deletions = await Promise.all(
    listed.value.result
      .filter((item) => item.key === params.key)
      .map((item) =>
        knowledgeRequest(
          {
            url: `${params.url}/items/${encodeURIComponent(item.id)}`,
            method: "DELETE",
            headers: params.endpoint.headers,
            providerId: PROVIDER_ID,
            signal: params.signal,
          },
          acknowledgedSchema,
        ),
      ),
  );
  const failure = deletions.find((result) => !result.ok && !failedWithStatus(result.error, 404));
  if (failure !== undefined && !failure.ok) return failure;
  return ok(undefined);
}

export const cloudflareAiSearchAdapter: KnowledgeStoreAdapter<CloudflareBackend> = {
  async upsert({ credentials, backend, document, signal }) {
    const endpoint = cloudflareAiSearchEndpoint(credentials);
    if (!endpoint.ok) return endpoint;
    const url = instanceUrl(endpoint.value, backend);

    let uploaded = await upload({ url, endpoint: endpoint.value, document, signal });
    if (!uploaded.ok && failedWithStatus(uploaded.error, 409)) {
      const cleared = await deleteByKey({
        url,
        endpoint: endpoint.value,
        key: itemKey(document.id),
        signal,
      });
      if (!cleared.ok) return cleared;
      uploaded = await upload({ url, endpoint: endpoint.value, document, signal });
      if (!uploaded.ok && failedWithStatus(uploaded.error, 409)) {
        return err(
          appError(
            "provider_error",
            "Cloudflare is still removing the previous version of this document. It will be retried.",
            { details: { provider: PROVIDER_ID }, retryable: true },
          ),
        );
      }
    }
    if (!uploaded.ok) return uploaded;

    if (uploaded.value.result.status === "error") {
      const reason = uploaded.value.result.error;
      return err(
        appError(
          "provider_error",
          reason === null || reason === undefined || reason === ""
            ? "Cloudflare could not index this document."
            : `Cloudflare could not index this document: ${reason}`,
          { details: { provider: PROVIDER_ID }, retryable: false },
        ),
      );
    }
    return ok({ passageCount: null });
  },

  async remove({ credentials, backend, documentId, signal }) {
    const endpoint = cloudflareAiSearchEndpoint(credentials);
    if (!endpoint.ok) return endpoint;
    return deleteByKey({
      url: instanceUrl(endpoint.value, backend),
      endpoint: endpoint.value,
      key: itemKey(documentId),
      signal,
    });
  },

  async search({ credentials, backend, query, topK, signal }) {
    const endpoint = cloudflareAiSearchEndpoint(credentials);
    if (!endpoint.ok) return endpoint;

    const found = await knowledgeRequest(
      {
        url: `${instanceUrl(endpoint.value, backend)}/search`,
        method: "POST",
        headers: { ...endpoint.value.headers, "content-type": "application/json" },
        providerId: PROVIDER_ID,
        body: JSON.stringify({
          query,
          ai_search_options: {
            retrieval: {
              max_num_results: Math.min(Math.max(Math.trunc(topK), 1), MAX_SEARCH_RESULTS),
            },
          },
        }),
        signal,
      },
      searchResponseSchema,
    );
    if (!found.ok) return found;

    return ok(
      found.value.result.chunks.map((chunk): KnowledgePassage => ({
        content: chunk.text,
        score: chunk.score,
        // Origin and title travel in the file's text rather than in item metadata.
        origin: null,
        title: null,
      })),
    );
  },
};
