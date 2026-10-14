import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CredentialField } from "@voxai/core";
import { collectFields, hintFieldFor } from "./credential-fields";

const accountSid = { key: "accountSid", label: "Account SID", secret: false } as const;
const authToken = { key: "authToken", label: "Auth token", secret: true } as const;
const region = { key: "region", label: "Region", secret: false, optional: true } as const;
const webhookSecret = {
  key: "webhookSecret",
  label: "Webhook secret",
  secret: true,
  minLength: 16,
} as const;

const twilioLike: readonly CredentialField[] = [accountSid, authToken, region];

describe("collectFields", () => {
  it("keeps the stored secret when its field is left blank", () => {
    const result = collectFields(
      twilioLike,
      { accountSid: "AC123", authToken: "" },
      { accountSid: "AC000", authToken: "stored-token" },
    );
    assert.deepEqual(result, {
      ok: true,
      fields: { accountSid: "AC123", authToken: "stored-token" },
    });
  });

  it("drops keys the provider does not declare", () => {
    const result = collectFields(
      twilioLike,
      { accountSid: "AC123", authToken: "token", stale: "old field" },
      {},
    );
    assert.deepEqual(result, { ok: true, fields: { accountSid: "AC123", authToken: "token" } });
  });

  it("names a required field neither the form nor the store has", () => {
    assert.deepEqual(collectFields(twilioLike, { accountSid: "AC123" }, {}), {
      ok: false,
      field: "authToken",
      message: "Auth token is required.",
    });
  });

  it("refuses a value shorter than the field's minimum", () => {
    assert.deepEqual(collectFields([webhookSecret], { webhookSecret: "short" }, {}), {
      ok: false,
      field: "webhookSecret",
      message: "Webhook secret must be at least 16 characters.",
    });
  });

  it("omits an empty optional field", () => {
    const result = collectFields(
      twilioLike,
      { accountSid: "AC123", authToken: "token", region: "  " },
      {},
    );
    assert.deepEqual(result, { ok: true, fields: { accountSid: "AC123", authToken: "token" } });
  });
});

describe("hintFieldFor", () => {
  it("picks the first secret field", () => {
    assert.equal(hintFieldFor(twilioLike), "authToken");
  });

  it("falls back to the first field when none is secret", () => {
    assert.equal(hintFieldFor([accountSid, region]), "accountSid");
  });
});
