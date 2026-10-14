import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AppError, Result } from "@voxai/core";
import { fetchSource, type FetchedSource } from "./knowledge-ingest";

/**
 * A knowledge source's URL is a workspace admin's choice, so fetching it must not reach
 * the worker's own network. These call `fetchSource` directly; none of them connects.
 */

const defaultPolicy = { allowsPrivateNetworks: false };

function expectError(result: Result<FetchedSource>): AppError {
  if (result.ok) assert.fail("expected the source fetch to be refused");
  return result.error;
}

describe("fetchSource", () => {
  it("refuses the cloud metadata address", async () => {
    const error = expectError(
      await fetchSource({
        kind: "url",
        origin: "http://169.254.169.254/latest/meta-data/",
        storageKey: null,
        storage: null,
        outbound: defaultPolicy,
      }),
    );
    assert.equal(error.code, "invalid_input");
    assert.equal(error.details?.["reason"], "private_address");
  });

  it("refuses a hostname that resolves to a private address", async () => {
    const error = expectError(
      await fetchSource({
        kind: "url",
        origin: "https://docs.example.test/",
        storageKey: null,
        storage: null,
        outbound: defaultPolicy,
        resolveHost: async () => [{ address: "10.0.0.5", family: 4 }],
      }),
    );
    assert.equal(error.code, "invalid_input");
    assert.equal(error.details?.["reason"], "private_address");
    assert.ok(!error.message.includes("10.0.0.5"), "the resolved address is not disclosed");
  });

  it("refuses a file:// origin", async () => {
    const error = expectError(
      await fetchSource({
        kind: "url",
        origin: "file:///etc/passwd",
        storageKey: null,
        storage: null,
        outbound: defaultPolicy,
      }),
    );
    assert.equal(error.code, "invalid_input");
  });
});
