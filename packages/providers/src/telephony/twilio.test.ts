import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { ignoredFrame, parseTwilioFrame, twilioAdapter, twilioFormSignature } from "./twilio";
import { scriptFetch } from "../testing/fake-fetch";
import { decodeBase64Audio, encodeBase64Audio } from "./wire";
import type { MediaEvent } from "./types";

/**
 * Tests for Twilio's signature verification and media frame parsing.
 *
 * The signature tests build their expected value from Twilio's *published algorithm*
 * rather than by calling `twilioFormSignature`. That is the whole point: a test that
 * asserts `verify(sign(x))` passes is satisfied by any self-consistent implementation,
 * including a wrong one. Reimplementing the documented steps independently means the two
 * only agree if this adapter actually matches what Twilio's servers do.
 *
 * Everything here is a pure function over a payload, so no socket and no credentials are
 * involved.
 */

/** Not a real credential: an arbitrary string that stands in for one. */
const authToken = "test_auth_token_0123456789abcdef";
const accountSid = "AC00000000000000000000000000000000";

const credentials = { accountSid, authToken };

/**
 * Twilio's signature, built from the documented steps.
 *
 * Deliberately a separate, naive implementation: sort the parameter keys, concatenate each
 * key immediately followed by its value onto the URL, HMAC-SHA1 with the auth token,
 * base64. Written against a plain object so it shares no code with the adapter's
 * form-parsing path.
 */
function referenceSignature(url: string, params: Readonly<Record<string, string>>): string {
  let signed = url;
  for (const key of Object.keys(params).toSorted()) {
    signed += key + (params[key] ?? "");
  }
  return createHmac("sha1", authToken).update(signed, "utf8").digest("base64");
}

/** The same parameters as a form body, in an order that is not the sorted order. */
function formBody(params: Readonly<Record<string, string>>): string {
  return new URLSearchParams(params).toString();
}

const webhookUrl = "https://voxai.example.com/telephony/twilio/status?callToken=abc123";

const statusParams = {
  CallSid: "CA11111111111111111111111111111111",
  CallStatus: "completed",
  CallDuration: "42",
  From: "+14155551234",
  To: "+14155555678",
  AccountSid: accountSid,
};

test("Twilio signature: the documented algorithm and the adapter agree", () => {
  const expected = referenceSignature(webhookUrl, statusParams);
  const actual = twilioFormSignature(webhookUrl, formBody(statusParams), authToken);
  assert.equal(actual, expected);
});

test("Twilio signature: parameter order in the body does not change the signature", () => {
  // Twilio sorts by key, so a body whose fields arrive in a different order must produce
  // the same signature. If this fails, the adapter is signing body order rather than key
  // order and would reject roughly every real webhook.
  const reordered =
    "To=%2B14155555678&CallSid=CA11111111111111111111111111111111&CallStatus=completed&CallDuration=42&From=%2B14155551234&AccountSid=" +
    accountSid;
  assert.equal(
    twilioFormSignature(webhookUrl, reordered, authToken),
    twilioFormSignature(webhookUrl, formBody(statusParams), authToken),
  );
});

test("Twilio webhook: a known-good signature verifies and normalises", () => {
  const rawBody = formBody(statusParams);
  const result = twilioAdapter.parseWebhook({
    rawBody,
    headers: { "X-Twilio-Signature": referenceSignature(webhookUrl, statusParams) },
    credentials,
    url: webhookUrl,
  });

  assert.ok(
    result.ok,
    `expected verification to succeed, got ${result.ok ? "" : result.error.code}`,
  );
  assert.equal(result.value.type, "status");
  assert.equal(result.value.providerCallId, statusParams.CallSid);
  assert.ok(result.value.type === "status");
  // Passed through unmapped, per the contract.
  assert.equal(result.value.providerStatus, "completed");
  assert.equal(result.value.durationSec, 42);
});

test("Twilio webhook: a tampered body is rejected", () => {
  // The attack this prevents: capture a real webhook, change which call it is about, and
  // replay it with the signature that was valid for the original.
  const signature = referenceSignature(webhookUrl, statusParams);
  const tampered = formBody({ ...statusParams, CallSid: "CA99999999999999999999999999999999" });

  const result = twilioAdapter.parseWebhook({
    rawBody: tampered,
    headers: { "X-Twilio-Signature": signature },
    credentials,
    url: webhookUrl,
  });

  assert.equal(result.ok, false);
  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
  assert.equal(result.error.retryable, false);
});

test("Twilio webhook: a tampered signature is rejected", () => {
  const signature = referenceSignature(webhookUrl, statusParams);
  // One byte different, same length — so this is not passing merely because of the length
  // check in `signaturesMatch`.
  const flipped = `${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`;
  assert.equal(flipped.length, signature.length);

  const result = twilioAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "X-Twilio-Signature": flipped },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Twilio webhook: a different URL is rejected", () => {
  // Twilio signs the URL, so a webhook replayed against a different endpoint of ours must
  // not verify.
  const result = twilioAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "X-Twilio-Signature": referenceSignature(webhookUrl, statusParams) },
    credentials,
    url: "https://voxai.example.com/telephony/twilio/incoming?callToken=abc123",
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Twilio webhook: a missing signature header is rejected, never trusted", () => {
  const result = twilioAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: {},
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Twilio webhook: the signature header is read case-insensitively", () => {
  // Node lowercases incoming header names. Reading only the canonical casing would reject
  // every real webhook while passing a test that supplies the canonical form.
  const result = twilioAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "x-twilio-signature": referenceSignature(webhookUrl, statusParams) },
    credentials,
    url: webhookUrl,
  });

  assert.ok(result.ok);
});

test("Twilio webhook: an inbound call has no status and carries both numbers", () => {
  const params = {
    CallSid: "CA22222222222222222222222222222222",
    From: "+14155551234",
    To: "+14155555678",
    AccountSid: accountSid,
  };
  const result = twilioAdapter.parseWebhook({
    rawBody: formBody(params),
    headers: { "X-Twilio-Signature": referenceSignature(webhookUrl, params) },
    credentials,
    url: webhookUrl,
  });

  assert.ok(result.ok);
  assert.equal(result.value.type, "incoming_call");
  assert.ok(result.value.type === "incoming_call");
  assert.equal(result.value.from, "+14155551234");
  assert.equal(result.value.to, "+14155555678");
});

test("Twilio webhook: verification failure outranks a malformed body", () => {
  // An unsigned request must be rejected as `forbidden` before its body is parsed.
  // Reporting `invalid_input` here would tell an attacker their unsigned payload reached
  // our schema, and how it failed.
  const result = twilioAdapter.parseWebhook({
    rawBody: "not=a&valid=payload",
    headers: { "X-Twilio-Signature": "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "forbidden");
});

test("Twilio webhook: a missing auth token reports a credential problem, not a rejection", () => {
  // The user has to reconnect the provider; telling them "forbidden" would send them
  // looking for the wrong fault.
  const result = twilioAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "X-Twilio-Signature": referenceSignature(webhookUrl, statusParams) },
    credentials: { accountSid },
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  assert.equal(result.error.code, "credential_missing");
});

test("Twilio webhook: no error carries the signature or the token", () => {
  const result = twilioAdapter.parseWebhook({
    rawBody: formBody(statusParams),
    headers: { "X-Twilio-Signature": "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" },
    credentials,
    url: webhookUrl,
  });

  assert.ok(!result.ok);
  const serialised = JSON.stringify({
    message: result.error.message,
    details: result.error.details,
  });
  assert.equal(serialised.includes(authToken), false, "the auth token must never be reported");
  assert.equal(
    serialised.includes(twilioFormSignature(webhookUrl, formBody(statusParams), authToken)),
    false,
    "the expected signature must never be reported: it is enough to forge the next request",
  );
});

// ---------------------------------------------------------------- media frames

/** Narrows a parsed frame to a `MediaEvent`, failing the test rather than the type check. */
function expectEvent(text: string): MediaEvent {
  const event = parseTwilioFrame(text);
  if (event === ignoredFrame) {
    // A `throw` rather than an assertion so the narrowing is the compiler's, not a comment's.
    throw new Error("expected a media event, got an ignored frame");
  }
  return event;
}

const startFrame = JSON.stringify({
  event: "start",
  sequenceNumber: "1",
  streamSid: "MZ00000000000000000000000000000000",
  start: {
    accountSid,
    streamSid: "MZ00000000000000000000000000000000",
    callSid: "CA11111111111111111111111111111111",
    tracks: ["inbound"],
    mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 },
    customParameters: { agentId: "agent-7" },
  },
});

test("frame: start reports the call, the stream and the negotiated format", () => {
  const event = expectEvent(startFrame);
  assert.equal(event.type, "start");
  assert.ok(event.type === "start");
  assert.equal(event.providerCallId, "CA11111111111111111111111111111111");
  assert.equal(event.streamId, "MZ00000000000000000000000000000000");
  // μ-law, not linear16. Getting this wrong is inaudible until a recording is played back.
  assert.deepEqual(event.audio, { encoding: "mulaw", sampleRate: 8000 });
  assert.deepEqual(event.customParameters, { agentId: "agent-7" });
});

test("frame: start with no custom parameters omits the key rather than sending undefined", () => {
  const withoutParams = JSON.parse(startFrame);
  delete withoutParams.start.customParameters;
  const event = expectEvent(JSON.stringify(withoutParams));
  assert.ok(event.type === "start");
  assert.equal("customParameters" in event, false);
});

test("frame: media decodes the payload and reports the stream-relative timestamp", () => {
  const audio = new Uint8Array([0xff, 0x7f, 0x00, 0x80, 0x11, 0xee]);
  const frame = JSON.stringify({
    event: "media",
    sequenceNumber: "3",
    streamSid: "MZ00000000000000000000000000000000",
    media: {
      track: "inbound",
      chunk: "1",
      // A string on the wire, which is why the schema coerces it.
      timestamp: "340",
      payload: encodeBase64Audio(audio),
    },
  });

  const event = expectEvent(frame);
  assert.ok(event.type === "audio");
  assert.deepEqual([...event.chunk.data], [...audio]);
  assert.equal(event.chunk.timestampMs, 340);
  assert.equal(event.chunk.encoding, "mulaw");
  assert.equal(event.chunk.sampleRate, 8000);
});

test("frame: mark becomes mark_reached, which is what barge-in waits on", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "mark",
      sequenceNumber: "4",
      streamSid: "MZ00000000000000000000000000000000",
      mark: { name: "utterance-3-end" },
    }),
  );
  assert.ok(event.type === "mark_reached");
  assert.equal(event.name, "utterance-3-end");
});

test("frame: dtmf reports the digit", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "dtmf",
      streamSid: "MZ00000000000000000000000000000000",
      sequenceNumber: "5",
      dtmf: { track: "inbound_track", digit: "7" },
    }),
  );
  assert.ok(event.type === "dtmf");
  assert.equal(event.digit, "7");
});

test("frame: stop ends the stream", () => {
  const event = expectEvent(
    JSON.stringify({
      event: "stop",
      sequenceNumber: "6",
      streamSid: "MZ00000000000000000000000000000000",
      stop: { accountSid, callSid: "CA11111111111111111111111111111111" },
    }),
  );
  assert.equal(event.type, "stop");
});

test("frame: the connected handshake is ignored rather than reported as an error", () => {
  // It is a real frame that carries nothing. Treating it as unrecognised would put a
  // spurious error at the start of every call.
  const event = parseTwilioFrame(
    JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }),
  );
  assert.equal(event, ignoredFrame);
});

test("frame: malformed JSON yields an error event rather than throwing", () => {
  const event = expectEvent("{not json");
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
});

test("frame: an unknown event type yields an error event rather than throwing", () => {
  const event = expectEvent(JSON.stringify({ event: "somethingNew", streamSid: "MZ0" }));
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
});

test("frame: a media frame missing its payload yields an error, not undefined audio", () => {
  // The failure this guards: a changed frame shape flowing on as `undefined` and reaching
  // the transcoder, rather than surfacing as a validated error.
  const event = expectEvent(
    JSON.stringify({
      event: "media",
      streamSid: "MZ0",
      media: { timestamp: "10" },
    }),
  );
  assert.ok(event.type === "error");
  assert.equal(event.error.code, "provider_error");
});

test("frame: an error event never carries the frame's audio payload", () => {
  // A media frame's payload *is* the caller's voice, and `cause` reaches the logs.
  const secret = encodeBase64Audio(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  const event = expectEvent(
    JSON.stringify({ event: "media", streamSid: "MZ0", media: { payload: secret } }),
  );
  assert.ok(event.type === "error");
  assert.equal(JSON.stringify(event.error).includes(secret), false);
});

// ----------------------------------------------------------------- audio codec

test("audio: base64 round-trips μ-law bytes exactly", () => {
  // Every byte value, so a sign-extension or offset bug anywhere in the range shows up.
  const original = new Uint8Array(256);
  for (let index = 0; index < 256; index += 1) original[index] = index;

  const decoded = decodeBase64Audio(encodeBase64Audio(original));
  assert.deepEqual([...decoded], [...original]);
});

test("audio: decoding gives a buffer whose bytes start at offset zero", () => {
  // `Buffer.from(text, "base64")` can return a view into Node's shared pool at a non-zero
  // offset. The transcode path reads linear16 as `new Int16Array(chunk.data.buffer)`, which
  // ignores `byteOffset` — so a pooled view silently decodes unrelated bytes as audio.
  const decoded = decodeBase64Audio(encodeBase64Audio(new Uint8Array([9, 8, 7, 6])));
  assert.equal(decoded.byteOffset, 0);
  assert.equal(decoded.buffer.byteLength, decoded.byteLength);
});

test("audio: encoding a subarray sends only its own bytes", () => {
  // `Buffer.from(view.buffer)` would encode the whole backing store, which on a subarray
  // means transmitting several frames of unrelated audio to the caller.
  const backing = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
  const window = backing.subarray(2, 5);

  const decoded = decodeBase64Audio(encodeBase64Audio(window));
  assert.deepEqual([...decoded], [2, 3, 4]);
});

// -------------------------------------------------------------------- twiml

test("twiml: the stream instruction escapes the ampersands in a signed URL", async () => {
  const answer = await twilioAdapter.answerIncoming({
    providerCallId: "CA0123456789abcdef0123456789abcdef",
    streamUrl: "wss://voxai.example.com/media?callId=7&token=abc",
    customParameters: { agentId: "agent-7" },
    credentials: {},
  });
  assert.ok(answer.ok && answer.value.kind === "respond", "Twilio answers in the response body");
  const { body, contentType } = answer.value;

  assert.match(contentType, /xml/);
  // A raw `&` makes Twilio reject the document with a generic parse failure, and every
  // stream URL has one because the token is a query parameter.
  assert.ok(body.includes("callId=7&amp;token=abc"));
  assert.equal(body.includes("token=abc&callId"), false);
  assert.ok(body.includes('<Parameter name="agentId" value="agent-7"/>'));
  // `<Connect>`, not `<Start>`: only `<Connect>` gives a two-way stream.
  assert.ok(body.includes("<Connect>"));
  // Nothing after `</Connect>`, so closing the socket ends the call.
  assert.ok(body.trimEnd().endsWith("</Connect></Response>"));
});

test("registry: the adapter declares the audio profile the engine transcodes for", () => {
  assert.deepEqual(twilioAdapter.audio, { encoding: "mulaw", sampleRate: 8000 });
  assert.equal(twilioAdapter.providerId, "twilio");
});

const numbersUrl = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers.json`;
const secondPageUri = `/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers.json?PageSize=1000&Page=1&PageToken=PA123`;
const engineIncoming = "https://engine.voxai.example.com/webhook/twilio/incoming";
const basicAuth = `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`;

type TwilioNumberJson = {
  readonly sid: string;
  readonly phone_number: string;
  readonly friendly_name: string;
  readonly voice_url: string;
  readonly voice_application_sid: string | null;
  readonly trunk_sid: string | null;
  readonly capabilities: Readonly<Record<"voice" | "sms", boolean>> & {
    readonly mms?: boolean;
    readonly fax?: boolean;
  };
};

function twilioNumber(overrides: Partial<TwilioNumberJson>): TwilioNumberJson {
  return {
    sid: "PN00000000000000000000000000000001",
    phone_number: "+14155550100",
    friendly_name: "(415) 555-0100",
    voice_url: "",
    voice_application_sid: null,
    trunk_sid: null,
    capabilities: { voice: true, sms: true, mms: false, fax: false },
    ...overrides,
  };
}

test("Twilio listNumbers: follows next_page_uri and reads each number's voice_url", async (t) => {
  const sent = scriptFetch(t, (request) =>
    request.url.includes("PageToken")
      ? {
          json: {
            incoming_phone_numbers: [
              twilioNumber({
                sid: "PN3",
                phone_number: "+14155550103",
                voice_url: "https://other.example.com/voice",
                voice_application_sid: "AP123",
              }),
              twilioNumber({
                sid: "PN4",
                phone_number: "+14155550104",
                voice_url: engineIncoming,
                trunk_sid: "TK123",
              }),
            ],
            next_page_uri: null,
          },
        }
      : {
          json: {
            incoming_phone_numbers: [
              twilioNumber({ sid: "PN1", voice_url: engineIncoming }),
              twilioNumber({
                sid: "PN2",
                phone_number: "+14155550102",
                friendly_name: "",
                capabilities: { voice: true, sms: false },
              }),
            ],
            next_page_uri: secondPageUri,
          },
        },
  );

  const listed = await twilioAdapter.listNumbers?.({ credentials });

  assert.deepEqual(
    sent.map(({ method, url, authorization }) => ({ method, url, authorization })),
    [
      { method: "GET", url: `${numbersUrl}?PageSize=1000`, authorization: basicAuth },
      { method: "GET", url: `https://api.twilio.com${secondPageUri}`, authorization: basicAuth },
    ],
  );
  assert.deepEqual(listed, {
    ok: true,
    value: [
      {
        phoneNumber: "+14155550100",
        providerNumberId: "PN1",
        label: "(415) 555-0100",
        capabilities: { voice: true, sms: true },
        inboundUrl: engineIncoming,
        onTrunk: false,
      },
      {
        phoneNumber: "+14155550102",
        providerNumberId: "PN2",
        label: null,
        capabilities: { voice: true, sms: false },
        inboundUrl: null,
        onTrunk: false,
      },
      {
        // An application sid overrides voice_url, so the URL is not where calls go.
        phoneNumber: "+14155550103",
        providerNumberId: "PN3",
        label: "(415) 555-0100",
        capabilities: { voice: true, sms: true },
        inboundUrl: null,
        onTrunk: false,
      },
      {
        // A trunk overrides voice_url too, and Bulbula does not take a number off a trunk.
        phoneNumber: "+14155550104",
        providerNumberId: "PN4",
        label: "(415) 555-0100",
        capabilities: { voice: true, sms: true },
        inboundUrl: null,
        onTrunk: true,
      },
    ],
  });
});

test("Twilio listNumbers: a carrier error is an Err", async (t) => {
  scriptFetch(t, () => ({ status: 500, json: { message: "boom" } }));
  const listed = await twilioAdapter.listNumbers?.({ credentials });
  assert.ok(listed !== undefined && !listed.ok);
  assert.equal(listed.error.code, "provider_error");
});

const pn1Url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers/PN1.json`;

test("Twilio setInboundUrl: reads the number, then posts VoiceUrl and clears its application", async (t) => {
  const sent = scriptFetch(t, () => ({
    json: twilioNumber({ sid: "PN1", voice_application_sid: "AP123" }),
  }));
  const result = await twilioAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "PN1",
    url: engineIncoming,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.deepEqual(sent, [
    { method: "GET", url: pn1Url, authorization: basicAuth, contentType: null, body: null },
    {
      method: "POST",
      url: pn1Url,
      authorization: basicAuth,
      contentType: "application/x-www-form-urlencoded",
      body: new URLSearchParams({
        VoiceUrl: engineIncoming,
        VoiceMethod: "POST",
        VoiceApplicationSid: "",
      }).toString(),
    },
  ]);
});

test("Twilio setInboundUrl: a number on a SIP trunk is refused and never updated", async (t) => {
  const sent = scriptFetch(t, () => ({ json: twilioNumber({ sid: "PN1", trunk_sid: "TK123" }) }));
  const result = await twilioAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "PN1",
    url: engineIncoming,
  });

  assert.ok(result !== undefined && !result.ok);
  assert.equal(result.error.code, "unsupported");
  assert.match(result.error.message, /trunk/);
  assert.deepEqual(
    sent.map(({ method }) => method),
    ["GET"],
  );
});

test("Twilio setInboundUrl: null clears VoiceUrl", async (t) => {
  const sent = scriptFetch(t, () => ({ json: { sid: "PN1" } }));
  const result = await twilioAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "PN1",
    url: null,
  });

  assert.deepEqual(result, { ok: true, value: undefined });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.method, "POST");
  assert.equal(sent[0]?.body, "VoiceUrl=");
});

test("Twilio setInboundUrl: a carrier error is an Err", async (t) => {
  scriptFetch(t, () => ({ status: 404, json: { message: "not found" } }));
  const result = await twilioAdapter.setInboundUrl?.({
    credentials,
    providerNumberId: "PN404",
    url: engineIncoming,
  });
  assert.ok(result !== undefined && !result.ok);
  assert.match(result.error.message, /404/);
});

// ---- routing and status

/** Verifies a signed form webhook, then reads its routing key from the same request. */
function parseAndRoute(params: Readonly<Record<string, string>>, endpoint: "incoming" | "status") {
  const rawBody = formBody(params);
  const headers = { "X-Twilio-Signature": referenceSignature(webhookUrl, params) };
  const parsed = twilioAdapter.parseWebhook({ rawBody, headers, credentials, url: webhookUrl });
  assert.ok(parsed.ok, "the fixture verifies");
  return {
    event: parsed.value,
    routing: twilioAdapter.routeWebhook({ rawBody, headers, endpoint }),
  };
}

test("Twilio routing: a status callback routes by the call the verified event names", () => {
  const { event, routing } = parseAndRoute(statusParams, "status");
  assert.deepEqual(routing, { kind: "call", providerCallId: event.providerCallId });
});

test("Twilio routing: an inbound call routes by the number the verified event names", () => {
  const { event, routing } = parseAndRoute(
    {
      CallSid: "CA22222222222222222222222222222222",
      From: "+14155551234",
      To: "+14155555678",
      AccountSid: accountSid,
    },
    "incoming",
  );
  assert.ok(event.type === "incoming_call");
  assert.deepEqual(routing, { kind: "number", dialled: event.to });
});

test("Twilio routing: a JSON body routes by its JSON fields", () => {
  const routing = twilioAdapter.routeWebhook({
    rawBody: JSON.stringify({ CallSid: "CA33333333333333333333333333333333" }),
    headers: { "content-type": "application/json" },
    endpoint: "status",
  });
  assert.deepEqual(routing, { kind: "call", providerCallId: "CA33333333333333333333333333333333" });
});

test("Twilio routing: an empty or missing key routes nowhere", () => {
  const headers = {};
  assert.equal(
    twilioAdapter.routeWebhook({ rawBody: "CallSid=", headers, endpoint: "status" }),
    null,
  );
  assert.equal(
    twilioAdapter.routeWebhook({ rawBody: "From=%2B14155551234", headers, endpoint: "incoming" }),
    null,
  );
});

test("Twilio callStatus: every status in its table maps", () => {
  const expected = {
    queued: "queued",
    initiated: "initiated",
    ringing_initiated: "initiated",
    ringing: "ringing",
    early_media: "ringing",
    in_progress: "in_progress",
    answered: "in_progress",
    in_progress_answered: "in_progress",
    completed: "completed",
    hangup: "completed",
    no_answer: "no_answer",
    timeout: "no_answer",
    busy: "busy",
    rejected: "rejected",
    declined: "rejected",
    canceled: "canceled",
    cancelled: "canceled",
    failed: "failed",
  } as const;
  for (const [status, callStatus] of Object.entries(expected)) {
    assert.equal(twilioAdapter.callStatus(status), callStatus, status);
  }
});

test("Twilio callStatus: spelling variants map the same, and an unknown word maps to null", () => {
  assert.equal(twilioAdapter.callStatus("No-Answer"), "no_answer");
  assert.equal(twilioAdapter.callStatus("in progress"), "in_progress");
  assert.equal(twilioAdapter.callStatus("machine"), null);
});
