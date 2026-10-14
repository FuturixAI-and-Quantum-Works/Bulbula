import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";
import { recordingRequestHeaders } from "./recording-fetch";

/**
 * Tests for the headers a recording download carries.
 *
 * The carrier's adapter decides, so these check the worker asks the right adapter and
 * passes its answer through. The Exotel and Vonage cases are the regression tests for
 * recordings that were downloaded without credentials, refused with a 401, and lost.
 */

const privateKeyPem = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ format: "pem", type: "pkcs8" })
  .toString();

const exotelCredentials = {
  accountSid: "voxaitest1",
  apiKey: "exotel-key-not-a-secret",
  apiToken: "exotel-token-not-a-secret",
  subdomain: "api.in.exotel.com",
};

function basic(user: string, secret: string): string {
  return `Basic ${Buffer.from(`${user}:${secret}`, "utf8").toString("base64")}`;
}

describe("recordingRequestHeaders", () => {
  it("sends basic auth over the API key and token to an Exotel host", () => {
    const result = recordingRequestHeaders({
      provider: "exotel",
      credentials: exotelCredentials,
      recordingUrl: "https://recordings.exotel.com/exotelrecordings/voxaitest1/abc.mp3",
    });
    assert.deepEqual(result, {
      ok: true,
      value: {
        authorization: basic(exotelCredentials.apiKey, exotelCredentials.apiToken),
      },
    });
  });

  it("sends a bearer JWT to a Vonage API host", () => {
    const result = recordingRequestHeaders({
      provider: "vonage",
      credentials: {
        applicationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        privateKey: privateKeyPem,
      },
      recordingUrl: "https://api.nexmo.com/v1/files/aaaaaaaa-0000-4000-8000-000000000001",
    });
    assert.ok(result.ok);
    const authorization = result.value.authorization;
    assert.ok(authorization !== undefined);
    assert.ok(authorization.startsWith("Bearer "));
    assert.equal(authorization.replace(/^Bearer /, "").split(".").length, 3);
  });

  it("sends the same Twilio basic auth the worker sent before", () => {
    const credentials = {
      accountSid: "AC00000000000000000000000000000000",
      authToken: "twilio-token-not-a-secret",
    };
    const result = recordingRequestHeaders({
      provider: "twilio",
      credentials,
      recordingUrl: `https://api.twilio.com/2010-04-01/Accounts/${credentials.accountSid}/Recordings/RE1`,
    });
    assert.deepEqual(result, {
      ok: true,
      value: { authorization: basic(credentials.accountSid, credentials.authToken) },
    });
  });

  it("sends basic auth over the Auth ID and token to Plivo's media host", () => {
    const credentials = {
      authId: "MA00000000000000000000",
      authToken: "plivo-token-not-a-secret",
    };
    const result = recordingRequestHeaders({
      provider: "plivo",
      credentials,
      recordingUrl: `https://media.plivo.com/v1/Account/${credentials.authId}/Recording/r1.mp3`,
    });
    assert.deepEqual(result, {
      ok: true,
      value: { authorization: basic(credentials.authId, credentials.authToken) },
    });
  });

  it("sends no header with a pre-signed Telnyx URL", () => {
    const result = recordingRequestHeaders({
      provider: "telnyx",
      credentials: { apiKey: "telnyx-key-not-a-secret", connectionId: "connection-1" },
      recordingUrl: "https://s3.amazonaws.com/telnyx-recordings/abc.mp3?X-Amz-Signature=x",
    });
    assert.deepEqual(result, { ok: true, value: {} });
  });

  it("reports credential_missing for an Exotel host when nothing is stored", () => {
    const result = recordingRequestHeaders({
      provider: "exotel",
      credentials: {},
      recordingUrl: "https://recordings.exotel.com/exotelrecordings/voxaitest1/abc.mp3",
    });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "credential_missing");
  });

  it("reports invalid_state for a carrier with no adapter", () => {
    const result = recordingRequestHeaders({
      provider: "sip",
      credentials: {},
      recordingUrl: "https://sip.example/r.mp3",
    });
    assert.ok(!result.ok);
    assert.equal(result.error.code, "invalid_state");
  });
});
