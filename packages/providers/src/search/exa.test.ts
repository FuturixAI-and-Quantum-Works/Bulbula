import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { z } from "zod";
import { exaSearchAdapter } from "./exa";

/** Exa search through a faked network: the request it sends and the results it returns. */

afterEach(() => {
  mock.restoreAll();
});

type Captured = { url: string; headers: Record<string, string>; body: unknown };

function fakeFetch(respond: () => Response): Captured[] {
  const captured: Captured[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    captured.push({
      url: String(input),
      headers: z.record(z.string(), z.string()).parse(init?.headers ?? {}),
      body: JSON.parse(z.string().parse(init?.body)),
    });
    return respond();
  });
  return captured;
}

async function search() {
  return exaSearchAdapter.search({
    credentials: { apiKey: "exa-key" },
    query: "FuturixAI pricing",
    maxResults: 3,
    timeoutMs: 4_000,
    signal: undefined,
  });
}

test("search: the key in x-api-key, a low-latency search with short highlights", async () => {
  const captured = fakeFetch(() =>
    Response.json({
      results: [
        {
          title: "Pricing",
          url: "https://futurixai.com/pricing",
          publishedDate: "2026-09-01",
          highlights: ["Plans start at ₹999.", "Enterprise on request."],
        },
        { title: null, url: "https://example.com", highlights: null, text: "Plain text." },
      ],
    }),
  );

  const result = await search();

  const [request] = captured;
  assert.equal(request?.url, "https://api.exa.ai/search");
  assert.equal(request?.headers["x-api-key"], "exa-key");
  assert.deepEqual(
    z.object({ query: z.string(), type: z.string(), numResults: z.number() }).parse(request?.body),
    { query: "FuturixAI pricing", type: "lite", numResults: 3 },
  );
  assert.deepEqual(result, {
    ok: true,
    value: [
      {
        title: "Pricing",
        url: "https://futurixai.com/pricing",
        snippet: "Plans start at ₹999. … Enterprise on request.",
        publishedDate: "2026-09-01",
      },
      { title: "https://example.com", url: "https://example.com", snippet: "Plain text." },
    ],
  });
});

test("search: a rejected key is a credential error, and no key never reaches the network", async () => {
  fakeFetch(() => new Response("Unauthorized", { status: 401 }));
  const rejected = await search();
  assert.equal(rejected.ok ? undefined : rejected.error.code, "credential_missing");

  const captured = fakeFetch(() => Response.json({ results: [] }));
  const missing = await exaSearchAdapter.search({
    credentials: {},
    query: "x",
    maxResults: 3,
    timeoutMs: 4_000,
    signal: undefined,
  });
  assert.equal(missing.ok ? undefined : missing.error.code, "credential_missing");
  assert.equal(captured.length, 0);
});
