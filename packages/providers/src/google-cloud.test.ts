import assert from "node:assert/strict";
import { test } from "node:test";
import { v2 } from "@google-cloud/speech";
import { v1 } from "@google-cloud/text-to-speech";
import { clientOptions, durationToMs, grpcError, parseServiceAccount } from "./google-cloud";
import { speechApiEndpoint } from "./stt/google";
import { dummyServiceAccountJson } from "./testing/fake-grpc";

const PRIVATE_KEY_MARKER = "not-a-real-key";

function failureMessage(serviceAccountJson: string | undefined): string {
  const credentials = serviceAccountJson === undefined ? {} : { serviceAccountJson };
  const result = parseServiceAccount(credentials);
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("unreachable");
  assert.equal(result.error.code, "credential_missing");
  assert.equal(result.error.details?.["field"], "serviceAccountJson");
  return result.error.message;
}

test("a well-formed key file parses to its email, key and project", () => {
  const result = parseServiceAccount({ serviceAccountJson: dummyServiceAccountJson });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.clientEmail, "voxai@voxai-test.iam.gserviceaccount.com");
  assert.equal(result.value.projectId, "voxai-test");
  assert.match(result.value.privateKey, /BEGIN PRIVATE KEY/);
});

test("a missing key file asks for one", () => {
  assert.match(failureMessage(undefined), /needs a service account JSON key/);
  assert.match(failureMessage("  "), /needs a service account JSON key/);
});

test("a key file that is not JSON says so without quoting it", () => {
  const message = failureMessage(`{"private_key": "${PRIVATE_KEY_MARKER}"`);
  assert.match(message, /not valid JSON/);
  assert.doesNotMatch(message, new RegExp(PRIVATE_KEY_MARKER));
});

test("a key file missing fields names them without quoting the key", () => {
  const message = failureMessage(JSON.stringify({ private_key: PRIVATE_KEY_MARKER }));
  assert.match(message, /client_email, project_id/);
  assert.doesNotMatch(message, new RegExp(PRIVATE_KEY_MARKER));
});

test("gRPC failures map onto error codes and keep Google's explanation", () => {
  const denied = grpcError({ code: 7, details: "Permission denied" }, "Text-to-Speech");
  assert.equal(denied.code, "credential_missing");
  assert.equal(denied.message, "Google Text-to-Speech failed: Permission denied");
  assert.equal(denied.retryable, false);
  const unavailable = grpcError({ code: 14, details: "Connection reset" }, "Speech-to-Text");
  assert.equal(unavailable.code, "provider_error");
  assert.equal(unavailable.retryable, true);
});

test("protobuf durations convert from string seconds and nanos", () => {
  assert.equal(durationToMs({ seconds: "271", nanos: 500_000_000 }), 271_500);
  assert.equal(durationToMs({ nanos: 40_000_000 }), 40);
  assert.equal(durationToMs(null), undefined);
});

test("both real clients load and construct from a parsed key file without a network call", async () => {
  const account = parseServiceAccount({ serviceAccountJson: dummyServiceAccountJson });
  assert.ok(account.ok);
  const speech = new v2.SpeechClient(clientOptions(account.value, speechApiEndpoint("us")));
  const textToSpeech = new v1.TextToSpeechClient(clientOptions(account.value));
  // Building the gRPC stubs resolves the credentials and the channel, which is lazy:
  // no connection is attempted until a call is made.
  await Promise.all([speech.initialize(), textToSpeech.initialize()]);
  await Promise.all([speech.close(), textToSpeech.close()]);
});
