import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { AppError, Result } from "@voxai/core";
import { isBlockedAddress } from "./blocked-addresses";
import {
  guardedFetch,
  type GuardedRequest,
  type GuardedResponse,
  type ResolveHost,
  type ResolvedAddress,
} from "./guarded-fetch";

/**
 * Runs against a real `node:http` server on 127.0.0.1. Test hostnames resolve through an
 * injected `resolveHost`, so nothing touches real DNS, and the tests that need to reach
 * the server allow 127.0.0.1 explicitly while still refusing every other blocked address.
 */

const MAX_BYTES = 1024;

let server: Server;
let port = 0;
let requestsSeen = 0;

before(async () => {
  server = createServer((incoming, outgoing) => {
    requestsSeen += 1;
    const path = incoming.url ?? "/";
    const redirect = (location: string) => {
      outgoing.writeHead(302, { location });
      outgoing.end();
    };

    switch (path) {
      case "/ok":
        outgoing.writeHead(200, { "content-type": "text/plain" });
        outgoing.end("hello");
        return;
      case "/redirect-ok":
        redirect("/ok");
        return;
      case "/redirect-internal":
        redirect(`http://internal.test:${port}/ok`);
        return;
      case "/redirect-metadata":
        redirect("http://169.254.169.254/latest/meta-data/");
        return;
      case "/loop":
        redirect("/loop");
        return;
      case "/redirect-same-origin":
        redirect("/auth");
        return;
      case "/redirect-cross-origin":
        redirect(`http://other.test:${port}/auth`);
        return;
      case "/auth":
        outgoing.writeHead(200);
        outgoing.end(incoming.headers.authorization === undefined ? "no-auth" : "auth");
        return;
      case "/big":
        // No content-length, so the cap has to be enforced while streaming.
        outgoing.writeHead(200);
        outgoing.write(Buffer.alloc(MAX_BYTES));
        outgoing.end(Buffer.alloc(1));
        return;
      case "/big-declared":
        outgoing.writeHead(200, { "content-length": String(MAX_BYTES * 2) });
        outgoing.end(Buffer.alloc(MAX_BYTES * 2));
        return;
      case "/slow":
        // Never answers.
        return;
      default:
        outgoing.writeHead(404);
        outgoing.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: a server listening on a TCP host and port reports an `AddressInfo`, never the
  // string form, which is only for pipes and Unix sockets.
  port = (server.address() as AddressInfo).port;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const hosts = new Map<string, readonly ResolvedAddress[]>([
  ["public.test", [{ address: "127.0.0.1", family: 4 }]],
  ["other.test", [{ address: "127.0.0.1", family: 4 }]],
  ["internal.test", [{ address: "10.0.0.5", family: 4 }]],
  ["metadata.test", [{ address: "169.254.169.254", family: 4 }]],
]);

type CountingResolver = { readonly resolveHost: ResolveHost; readonly calls: () => number };

/** Resolves the test hostnames and counts each call. */
function testResolver(): CountingResolver {
  let calls = 0;
  return {
    resolveHost: async (hostname) => {
      calls += 1;
      return hosts.get(hostname) ?? [];
    },
    calls: () => calls,
  };
}

/** Lets the test server through while refusing every other blocked address. */
const allowTestServer = (address: string) => address === "127.0.0.1" || !isBlockedAddress(address);

function fetchTest(
  path: string,
  overrides: Partial<GuardedRequest> = {},
): Promise<Result<GuardedResponse>> {
  return guardedFetch({
    url: `http://public.test:${port}${path}`,
    timeoutMs: 2_000,
    maxBytes: MAX_BYTES,
    maxRedirects: 3,
    policy: { allowsPrivateNetworks: false },
    resolveHost: testResolver().resolveHost,
    isAllowedAddress: allowTestServer,
    ...overrides,
  });
}

function expectError(result: Result<GuardedResponse>): AppError {
  assert.equal(result.ok, false, "expected the fetch to fail");
  if (result.ok) throw new Error("unreachable");
  return result.error;
}

function expectResponse(result: Result<GuardedResponse>): GuardedResponse {
  if (!result.ok)
    assert.fail(`expected a response, got ${result.error.code}: ${result.error.message}`);
  return result.value;
}

function assertRefused(error: AppError): void {
  assert.equal(error.code, "invalid_input");
  assert.equal(error.details?.["reason"], "private_address");
  assert.equal(error.retryable, false);
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

test("a GET returns the status, the body and the host", async () => {
  const response = expectResponse(await fetchTest("/ok"));
  assert.equal(response.status, 200);
  assert.equal(response.ok, true);
  assert.equal(text(response.bytes), "hello");
  assert.equal(response.host, `public.test:${port}`);
  assert.equal(response.headers.get("content-type"), "text/plain");
});

test("a literal private IP is refused under the default policy without connecting", async () => {
  const requestsBefore = requestsSeen;
  const error = expectError(
    await guardedFetch({
      url: `http://127.0.0.1:${port}/ok`,
      timeoutMs: 2_000,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      policy: { allowsPrivateNetworks: false },
    }),
  );
  assertRefused(error);
  assert.equal(requestsSeen, requestsBefore, "the server was never reached");
});

test("a hostname that resolves to a private address is refused without connecting", async () => {
  const requestsBefore = requestsSeen;
  const error = expectError(
    await guardedFetch({
      url: `http://public.test:${port}/ok`,
      timeoutMs: 2_000,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      policy: { allowsPrivateNetworks: false },
      resolveHost: testResolver().resolveHost,
    }),
  );
  assertRefused(error);
  assert.equal(requestsSeen, requestsBefore, "the server was never reached");
});

test("one private record among public ones refuses the host", async () => {
  const requestsBefore = requestsSeen;
  const error = expectError(
    await guardedFetch({
      url: `http://mixed.test:${port}/ok`,
      timeoutMs: 2_000,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      policy: { allowsPrivateNetworks: false },
      resolveHost: async () => [
        { address: "8.8.8.8", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ],
    }),
  );
  assertRefused(error);
  assert.equal(requestsSeen, requestsBefore, "nothing was dialled");
});

test("a redirect to a private hostname or a literal metadata address is refused", async () => {
  assertRefused(expectError(await fetchTest("/redirect-internal")));
  assertRefused(expectError(await fetchTest("/redirect-metadata")));
});

test("a same-origin redirect is followed, and returned as-is when redirects are off", async () => {
  const followed = expectResponse(await fetchTest("/redirect-ok", { maxRedirects: 1 }));
  assert.equal(followed.status, 200);
  assert.equal(text(followed.bytes), "hello");

  const unfollowed = expectResponse(await fetchTest("/redirect-ok", { maxRedirects: 0 }));
  assert.equal(unfollowed.status, 302);
  assert.equal(unfollowed.ok, false);
  assert.equal(unfollowed.headers.get("location"), "/ok");
});

test("a redirect loop stops after maxRedirects", async () => {
  const error = expectError(await fetchTest("/loop", { maxRedirects: 3 }));
  assert.equal(error.code, "invalid_input");
  assert.match(error.message, /redirected too many times/);
});

test("authorization is dropped on a cross-origin redirect and kept on a same-origin one", async () => {
  const headers = { Authorization: "Basic dGVzdDp0ZXN0" };
  const crossOrigin = expectResponse(await fetchTest("/redirect-cross-origin", { headers }));
  assert.equal(text(crossOrigin.bytes), "no-auth");

  const sameOrigin = expectResponse(await fetchTest("/redirect-same-origin", { headers }));
  assert.equal(text(sameOrigin.bytes), "auth");
});

test("a POST is not redirected: the 302 comes back as the response", async () => {
  const response = expectResponse(await fetchTest("/redirect-ok", { method: "POST", body: "{}" }));
  assert.equal(response.status, 302);
});

test("a body past maxBytes is refused, streamed or declared", async () => {
  const streamed = expectError(await fetchTest("/big"));
  assert.equal(streamed.code, "invalid_input");
  assert.match(streamed.message, /sent more than 1024 bytes/);

  const declared = expectError(await fetchTest("/big-declared"));
  assert.equal(declared.code, "invalid_input");
  assert.match(declared.message, /sent more than 1024 bytes/);
});

test("a host that never answers times out", async () => {
  const error = expectError(await fetchTest("/slow", { timeoutMs: 200 }));
  assert.equal(error.code, "provider_timeout");
  assert.equal(error.retryable, true);
});

test("a non-http scheme is refused", async () => {
  const error = expectError(await fetchTest("/", { url: "ftp://public.test/x" }));
  assert.equal(error.code, "invalid_input");
  assert.equal(error.details?.["protocol"], "ftp:");
});

test("the opt-out lets a private address through", async () => {
  const response = expectResponse(
    await guardedFetch({
      url: `http://127.0.0.1:${port}/ok`,
      timeoutMs: 2_000,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      policy: { allowsPrivateNetworks: true },
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(text(response.bytes), "hello");
});

test("the host is resolved exactly once per hop", async () => {
  const resolver = testResolver();
  const response = expectResponse(
    await fetchTest("/redirect-ok", { maxRedirects: 1, resolveHost: resolver.resolveHost }),
  );
  assert.equal(response.status, 200);
  assert.equal(resolver.calls(), 2, "two hops, two resolutions");
});

test("no refusal message carries a private address", async () => {
  const refusals = [
    await guardedFetch({
      url: `http://127.0.0.1:${port}/ok`,
      timeoutMs: 2_000,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      policy: { allowsPrivateNetworks: false },
    }),
    await guardedFetch({
      url: `http://public.test:${port}/ok`,
      timeoutMs: 2_000,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      policy: { allowsPrivateNetworks: false },
      resolveHost: testResolver().resolveHost,
    }),
    await guardedFetch({
      url: `http://mixed.test:${port}/ok`,
      timeoutMs: 2_000,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      policy: { allowsPrivateNetworks: false },
      resolveHost: async () => [
        { address: "8.8.8.8", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ],
    }),
    await fetchTest("/redirect-internal"),
    await fetchTest("/redirect-metadata"),
  ];

  for (const refusal of refusals) {
    const { message } = expectError(refusal);
    for (const address of ["10.0.0.5", "127.0.0.1", "169.254"]) {
      assert.ok(!message.includes(address), `"${message}" mentions ${address}`);
    }
  }
});
