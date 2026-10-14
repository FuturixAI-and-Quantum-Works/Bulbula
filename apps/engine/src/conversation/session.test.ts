import assert from "node:assert/strict";
import { mock, test } from "node:test";
import {
  appError,
  audioProfileFor,
  defaultAgentConfig,
  err,
  ok,
  type AgentConfig,
  type Result,
} from "@voxai/core";
import type {
  LlmAdapter,
  LlmEvent,
  LlmMessage,
  LlmToolDefinition,
  MediaEvent,
  SynthesisEvent,
  TranscriptEvent,
} from "@voxai/providers";
import type { CallControl, SessionOutcome } from "./session.js";

/**
 * The conversation loop driven end to end with a scripted model and fake carrier.
 *
 * Every provider is a fake, so these assert what reaches the carrier: how many hangups,
 * which transfer, and what the caller heard. The database write for each turn is stubbed.
 */

mock.module("../store/call.js", { namedExports: { appendTurn: async () => {} } });

const { configureLogging } = await import("../log.js");
const { runSession } = await import("./session.js");

configureLogging("error");

/** An async stream the test pushes into, ending when closed. */
function channel<T>() {
  const items: T[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  const notify = () => {
    wake?.();
    wake = null;
  };
  return {
    push(item: T) {
      items.push(item);
      notify();
    },
    close() {
      closed = true;
      notify();
    },
    async *[Symbol.asyncIterator](): AsyncGenerator<T> {
      for (;;) {
        const next = items.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (closed) return;
        // eslint-disable-next-line no-await-in-loop -- a stream waits for each item in turn
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
}

async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    // eslint-disable-next-line no-await-in-loop -- polling
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

type ModelRequest = {
  readonly messages: readonly LlmMessage[];
  readonly tools: readonly LlmToolDefinition[] | undefined;
};

type TransferRequest = Parameters<CallControl["transfer"]>[0];

/** A fake call: carrier, transcriber, synthesizer and a model that replays `replies`. */
function fakeCall(params: {
  readonly config: AgentConfig;
  readonly replies: readonly (readonly LlmEvent[])[];
  /** The carrier's answer to a transfer. It may close the stream first, as carriers do. */
  readonly transfer?: (
    request: TransferRequest,
    carrier: { readonly endStream: () => void },
  ) => Promise<Result<void>>;
}) {
  const media = channel<MediaEvent>();
  const endStream = () => media.push({ type: "stop" });
  const transcripts = channel<TranscriptEvent>();
  const synthesis = channel<SynthesisEvent>();

  /** What happened on the call, in order, so a test can assert sequence. */
  const timeline: string[] = [];
  const requests: ModelRequest[] = [];
  const transfers: TransferRequest[] = [];
  const synthesizerLanguages: (string | undefined)[] = [];
  let hangups = 0;
  let reply = 0;

  const llm: LlmAdapter = {
    providerId: "openai",
    generate: (request) => {
      requests.push({ messages: request.messages, tools: request.tools });
      const events = params.replies[reply] ?? [{ type: "done", reason: "stop" }];
      reply += 1;
      return (async function* () {
        yield* events;
      })();
    },
  };

  const outcome: Promise<SessionOutcome> = runSession({
    callId: "call-1",
    workspaceId: "workspace-1",
    direction: "outbound",
    config: params.config,
    basePrompt: "You are a helpful agent.",
    localizedPrompts: {},
    variables: {},
    tools: [],
    media: {
      events: media,
      writeAudio: async () => {},
      clear: async () => {},
      mark: async () => {},
      hangup: async () => {
        hangups += 1;
        timeline.push("hangup");
      },
      close: async () => media.close(),
    },
    mediaAudio: audioProfileFor(params.config.telephonyProvider),
    providers: {
      transcriber: {
        credentials: {},
        adapter: {
          providerId: "deepgram",
          open: async () =>
            ok({
              write: async () => {},
              finish: async () => {},
              events: transcripts,
              close: async () => transcripts.close(),
            }),
        },
      },
      llm: { adapter: llm, credentials: {} },
      synthesizer: {
        credentials: {},
        adapter: {
          providerId: "elevenlabs",
          listVoices: async () => ok([]),
          open: async ({ language }) => {
            synthesizerLanguages.push(language);
            return ok({
              speak: async (text: string) => {
                timeline.push(`say: ${text}`);
              },
              flush: async () => {},
              cancel: async () => {},
              events: synthesis,
              close: async () => synthesis.close(),
            });
          },
        },
      },
    },
    callControl: {
      transfer: async (request) => {
        transfers.push(request);
        timeline.push(`transfer: ${request.to}`);
        return params.transfer === undefined
          ? ok(undefined)
          : params.transfer(request, { endStream });
      },
      mediaStarted: () => {},
    },
    signal: new AbortController().signal,
    drainMs: 0,
  });

  media.push({
    type: "start",
    providerCallId: "CA-live",
    streamId: "MZ-1",
    audio: audioProfileFor("twilio"),
  });

  return {
    outcome,
    timeline,
    requests,
    transfers,
    synthesizerLanguages,
    hangups: () => hangups,
    /** The caller says something and stops talking. */
    say(text: string) {
      transcripts.push({ type: "final", text, timestampMs: 0, audioDurationMs: 500 });
      transcripts.push({ type: "turn_end", timestampMs: 1 });
    },
    /** The carrier closes the media stream. */
    endStream,
  };
}

function toolCall(name: string, args: Record<string, string>): LlmEvent {
  return {
    type: "tool_call",
    call: { id: `call-${name}`, name, argumentsJson: JSON.stringify(args) },
  };
}

const done: LlmEvent = { type: "done", reason: "tool_calls" };

function withConversation(conversation: Partial<AgentConfig["conversation"]>): AgentConfig {
  return {
    ...defaultAgentConfig,
    conversation: { ...defaultAgentConfig.conversation, ...conversation },
  };
}

const transferTarget = {
  mode: "warm",
  destination: "+14155550199",
  callerMessage: "Connecting you now.",
} as const;

test("the model is offered end_call and the carrier gets exactly one hangup after the farewell", async () => {
  const call = fakeCall({
    config: withConversation({ farewellMessage: { "en-US": "Goodbye!" } }),
    replies: [[toolCall("end_call", { reason: "resolved" }), done]],
  });

  call.say("That's all, thanks.");
  const outcome = await call.outcome;

  assert.deepEqual(
    call.requests[0]?.tools?.map((tool) => tool.name),
    ["end_call"],
    "allowModelHangup offers end_call with no tool row",
  );
  assert.equal(outcome.hangupReason, "agent_completed");
  assert.equal(call.hangups(), 1);
  assert.deepEqual(
    call.timeline,
    ["say: Goodbye!", "hangup"],
    "the farewell plays before the hangup",
  );
});

test("the synthesizer is opened in the agent's primary language", async () => {
  const call = fakeCall({
    config: { ...withConversation({}), primaryLanguage: "hi-IN" },
    replies: [[toolCall("end_call", { reason: "resolved" }), done]],
  });

  call.say("Bas, dhanyavaad.");
  await call.outcome;

  assert.deepEqual(call.synthesizerLanguages, ["hi-IN"]);
});

test("an agent that may not hang up is not offered end_call", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Sure." },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("Hello?");
  await until(() => call.requests.length === 1, "the model to be asked");
  call.endStream();
  await call.outcome;

  assert.equal(call.requests[0]?.tools, undefined, "no tools at all reach the model");
});

test("transfer_call is offered from config, and the carrier gets one transfer to the configured number", async () => {
  const call = fakeCall({
    config: withConversation({ transfer: transferTarget }),
    replies: [[toolCall("transfer_call", { reason: "wants a person" }), done]],
  });

  call.say("Can I talk to a human?");
  const outcome = await call.outcome;

  assert.ok(call.requests[0]?.tools?.some((tool) => tool.name === "transfer_call"));
  assert.deepEqual(call.transfers, [
    // The live id from the stream's start frame, which on Plivo differs from the dial id.
    { providerCallId: "CA-live", to: "+14155550199", mode: "warm" },
  ]);
  assert.deepEqual(call.timeline, ["say: Connecting you now.", "transfer: +14155550199"]);
  assert.equal(outcome.hangupReason, "transferred");
  assert.equal(outcome.transferredTo, "+14155550199");
  assert.equal(call.hangups(), 0, "hanging up after a transfer would cut off the caller");
});

test("a stream that closes while the carrier is accepting the transfer still ends as transferred", async () => {
  const call = fakeCall({
    config: withConversation({ transfer: transferTarget }),
    replies: [[toolCall("transfer_call", { reason: "wants a person" }), done]],
    transfer: async (_request, carrier) => {
      carrier.endStream();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return ok(undefined);
    },
  });

  call.say("Put me through.");
  const outcome = await call.outcome;

  assert.equal(outcome.hangupReason, "transferred");
  assert.equal(outcome.transferredTo, "+14155550199");
});

test("a refused transfer is told to the model, and the call carries on", async () => {
  const call = fakeCall({
    config: withConversation({ transfer: transferTarget }),
    replies: [
      [toolCall("transfer_call", { reason: "wants a person" }), done],
      [
        { type: "text_delta", text: "Sorry, I couldn't connect you." },
        { type: "done", reason: "stop" },
      ],
    ],
    transfer: async () =>
      err(appError("provider_error", "The carrier refused the transfer.", { retryable: false })),
  });

  call.say("Can I talk to a human?");
  await until(() => call.requests.length === 2, "the model to answer the failure");
  await until(
    () => call.timeline.includes("say: Sorry, I couldn't connect you."),
    "the apology to be spoken",
  );

  const toolMessage = call.requests[1]?.messages.find((message) => message.role === "tool");
  assert.match(
    toolMessage?.role === "tool" ? toolMessage.content : "",
    /transfer failed: The carrier refused the transfer\./,
  );
  assert.equal(call.hangups(), 0, "the call is still up after a failed transfer");

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(call.transfers.length, 1);
  assert.equal(outcome.hangupReason, "caller_hangup");
  assert.equal(outcome.transferredTo, undefined, "no transfer is recorded when none happened");
});

test("an agent with a second language is offered switch_language limited to its languages", async () => {
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), additionalLanguages: ["hi-IN"] },
    replies: [[{ type: "done", reason: "stop" }]],
  });

  call.say("Namaste");
  await until(() => call.requests.length === 1, "the model to be asked");
  call.endStream();
  await call.outcome;

  const offered = call.requests[0]?.tools?.find((tool) => tool.name === "switch_language");
  assert.deepEqual(offered?.parameters["properties"], {
    language: {
      type: "string",
      enum: ["en-US", "hi-IN"],
      description: "The BCP 47 tag of the language to switch to.",
    },
  });
});
