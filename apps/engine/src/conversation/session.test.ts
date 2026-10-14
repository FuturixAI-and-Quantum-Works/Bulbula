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
    /** Items pushed and not yet consumed, so a test can wait for a pump to catch up. */
    pending: () => items.length,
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
  /**
   * Whether the carrier echoes each mark as soon as it is sent, as if everything before
   * it had already played. Default true. False lets a test decide when the caller has
   * heard the audio, with `reachLastMark`.
   */
  readonly echoMarks?: boolean;
  /** Awaited before the model yields anything, so a test can act while a reply is pending. */
  readonly modelGate?: Promise<void>;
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
  let clears = 0;
  let cancels = 0;
  const marks: string[] = [];
  let hasPendingText = false;
  let reply = 0;
  const profile = audioProfileFor(params.config.telephonyProvider);

  const llm: LlmAdapter = {
    providerId: "openai",
    generate: (request) => {
      requests.push({ messages: request.messages, tools: request.tools });
      const events = params.replies[reply] ?? [{ type: "done", reason: "stop" }];
      reply += 1;
      return (async function* () {
        await params.modelGate;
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
      clear: async () => {
        clears += 1;
      },
      mark: async (name: string) => {
        marks.push(name);
        if (params.echoMarks ?? true) media.push({ type: "mark_reached", name });
      },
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
                hasPendingText = true;
              },
              flush: async () => {
                if (!hasPendingText) return;
                hasPendingText = false;
                synthesis.push({
                  type: "audio",
                  chunk: {
                    data: new Uint8Array(160),
                    encoding: profile.encoding,
                    sampleRate: profile.sampleRate,
                    timestampMs: 0,
                  },
                });
                synthesis.push({ type: "done", characterCount: 0 });
              },
              cancel: async () => {
                cancels += 1;
                hasPendingText = false;
              },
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
    marks,
    clears: () => clears,
    cancels: () => cancels,
    /** The carrier reports that the caller has heard everything up to the newest mark. */
    reachLastMark() {
      const name = marks.at(-1);
      if (name === undefined) throw new Error("no mark has been written");
      media.push({ type: "mark_reached", name });
    },
    /** The caller starts talking, before the transcriber has any words. */
    callerStartsSpeaking() {
      transcripts.push({ type: "speech_started", timestampMs: 2 });
    },
    /** Waits until every pump has consumed what was pushed, then one more tick. */
    async settled() {
      await until(
        () => media.pending() === 0 && transcripts.pending() === 0 && synthesis.pending() === 0,
        "the call to settle",
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
    },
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

test("the caller talking over the greeting interrupts it", async () => {
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Hello, this is Vox.", allowModelHangup: false }),
    replies: [],
    echoMarks: false,
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  call.say("Hi, who is this?");
  await until(() => call.clears() === 1, "the barge-in");

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(call.cancels(), 1);
  assert.equal(outcome.userInterruptedAgent, 1);
});

test("with discardPreWelcomeUtterance a reply over the greeting does not interrupt it", async () => {
  const call = fakeCall({
    config: withConversation({
      welcomeMessage: "Hello, this is Vox.",
      allowModelHangup: false,
      discardPreWelcomeUtterance: true,
    }),
    replies: [],
    echoMarks: false,
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  call.say("Hi, who is this?");
  await call.settled();

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(call.clears(), 0);
  assert.equal(outcome.userInterruptedAgent, 0);
});

test("the agent saying nothing while the caller talks is not counted as cutting in", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Sure, one moment." },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("I need help");
  await until(() => call.timeline.includes("say: Sure, one moment."), "the reply");

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.agentInterruptedUser, 0);
});

test("after the greeting has played, the caller's first reply is a turn, not an interruption", async () => {
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Hello, this is Vox.", allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Happy to help." },
        { type: "done", reason: "stop" },
      ],
    ],
    echoMarks: false,
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  call.reachLastMark();
  await call.settled();
  call.say("I need some help");
  await until(() => call.requests.length === 1, "the model to be asked");
  assert.equal(call.clears(), 0, "nothing was playing, so nothing is cleared");
  assert.equal(call.cancels(), 0);

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.userInterruptedAgent, 0);
});

test("the end of a reply can still be interrupted after the model has finished", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Here is a fairly long answer." },
        { type: "done", reason: "stop" },
      ],
    ],
    echoMarks: false,
  });

  call.say("First question please");
  await until(() => call.marks.length === 1, "the reply's mark");
  await call.settled();
  call.say("Wait, stop that");
  await until(() => call.clears() === 1, "the barge-in");

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.userInterruptedAgent, 1);
});

test("once the reply has been heard, the caller's next words are a turn", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Here is a fairly long answer." },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("First question please");
  await until(() => call.marks.length === 1, "the reply's mark");
  await call.settled();
  call.say("Thanks, and another");
  await until(() => call.requests.length === 2, "the model to be asked again");

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(call.clears(), 0);
  assert.equal(outcome.userInterruptedAgent, 0);
});

test("the agent starting to talk while the caller is mid-utterance counts as cutting in", async () => {
  let release: (() => void) | undefined;
  const modelGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Sure, one moment." },
        { type: "done", reason: "stop" },
      ],
    ],
    modelGate,
  });

  call.say("I need help");
  await until(() => call.requests.length === 1, "the model to be asked");
  call.callerStartsSpeaking();
  await call.settled();
  release?.();
  await until(() => call.timeline.includes("say: Sure, one moment."), "the reply");

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.agentInterruptedUser, 1);
});
