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
import type { TurnRecord } from "../store/call.js";
import { PreparedAudio } from "./greeting-audio.js";
import type { CallControl, SessionOutcome } from "./session.js";
import type { ToolSources } from "./tool-sources.js";

/**
 * The conversation loop driven end to end with a scripted model and fake carrier.
 *
 * Every provider is a fake, so these assert what reaches the carrier: how many hangups,
 * which transfer, and what the caller heard. The database write for each turn is stubbed.
 */

/** Every turn the session persisted, across all tests; filter by text to find one's own. */
const persisted: TurnRecord[] = [];
mock.module("../store/call.js", {
  namedExports: {
    appendTurn: async (turn: TurnRecord) => {
      persisted.push(turn);
    },
  },
});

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

/**
 * A reply for tests that do not care what the model says. Not empty: an empty reply is a
 * failure the session asks again about, which would add requests the test did not expect.
 */
const okReply: readonly LlmEvent[] = [
  { type: "text_delta", text: "Okay." },
  { type: "done", reason: "stop" },
];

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
  /**
   * Keeps the first reply's stream open after its events, until the turn is aborted, and
   * then throws as a real response body does when its request is aborted.
   */
  readonly holdFirstReplyOpen?: boolean;
  /**
   * Replies, by index, whose stream sends nothing at all until its request is aborted, as
   * a provider that accepted a request and then went quiet did on a live call.
   */
  readonly stallReplies?: readonly number[];
  /** Bytes of audio each utterance makes. Default 160, one 20ms frame. */
  readonly replyAudioBytes?: number;
  /** Web search and MCP servers for the call. None when absent. */
  readonly toolSources?: ToolSources;
  /** A greeting synthesised ahead, as one made while the phone rang. */
  readonly preparedGreeting?: PreparedAudio;
  /** Awaited by both provider handshakes, so a test can act while they are opening. */
  readonly openGate?: Promise<void>;
  /** Calls to the voice's `speak`, by index, that never return, as a stuck provider's. */
  readonly hangingSpeaks?: readonly number[];
  /** How long a caller's turn may go unanswered. Ten seconds when absent. */
  readonly replyWatchdogMs?: number;
}) {
  const media = channel<MediaEvent>();
  const endStream = () => media.push({ type: "stop" });
  /** The open transcriber's events. Replaced on each open, as a real reconnect is. */
  let transcripts = channel<TranscriptEvent>();
  let transcriberOpens = 0;
  /** The open voice's events. Replaced on each open, as a voice reopened in a new language is. */
  let synthesis = channel<SynthesisEvent>();

  /** What happened on the call, in order, so a test can assert sequence. */
  const timeline: string[] = [];
  const requests: ModelRequest[] = [];
  const transfers: TransferRequest[] = [];
  const synthesizerLanguages: (string | undefined)[] = [];
  const transcriberLanguages: (string | undefined)[] = [];
  let hangups = 0;
  let audioWrites = 0;
  let transcriberOpened = false;
  let clears = 0;
  let cancels = 0;
  const marks: string[] = [];
  let hasPendingText = false;
  let reply = 0;
  let speaks = 0;
  const profile = audioProfileFor(params.config.telephonyProvider);

  const llm: LlmAdapter = {
    providerId: "openai",
    generate: (request) => {
      requests.push({ messages: request.messages, tools: request.tools });
      const events = params.replies[reply] ?? okReply;
      const holdsOpen = params.holdFirstReplyOpen === true && reply === 0;
      const stalls = params.stallReplies?.includes(reply) === true;
      reply += 1;
      /** Throws once the request is aborted, as a real response body does. */
      const untilAborted = () =>
        new Promise<never>((_resolve, reject) => {
          request.signal.addEventListener(
            "abort",
            () => reject(new DOMException("The operation was aborted.", "AbortError")),
            { once: true },
          );
        });
      return (async function* () {
        await params.modelGate;
        if (stalls) await untilAborted();
        yield* events;
        if (!holdsOpen) return;
        await untilAborted();
      })();
    },
  };

  const outcome: Promise<SessionOutcome> = runSession({
    callId: "call-1",
    workspaceId: "workspace-1",
    direction: "outbound",
    // As Vobiz reports it, without the "+".
    callerNumber: "918766315644",
    config: params.config,
    basePrompt: "You are a helpful agent.",
    localizedPrompts: {},
    variables: {},
    tools: [],
    media: {
      events: media,
      writeAudio: async () => {
        audioWrites += 1;
      },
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
          open: async ({ config: listening }) => {
            await params.openGate;
            transcriberLanguages.push(listening.language);
            transcriberOpened = true;
            if (transcriberOpens > 0) transcripts = channel<TranscriptEvent>();
            transcriberOpens += 1;
            const events = transcripts;
            return ok({
              write: async () => {},
              finish: async () => {},
              events,
              close: async () => events.close(),
            });
          },
        },
      },
      llm: { adapter: llm, credentials: {} },
      synthesizer: {
        credentials: {},
        adapter: {
          providerId: "elevenlabs",
          listVoices: async () => ok([]),
          open: async ({ language }) => {
            await params.openGate;
            synthesizerLanguages.push(language);
            const events = channel<SynthesisEvent>();
            synthesis = events;
            return ok({
              speak: async (text: string) => {
                const index = speaks;
                speaks += 1;
                if (params.hangingSpeaks?.includes(index) === true) {
                  timeline.push(`stuck: ${text}`);
                  await new Promise<never>(() => {});
                }
                timeline.push(`say: ${text}`);
                hasPendingText = true;
              },
              flush: async () => {
                if (!hasPendingText) return;
                hasPendingText = false;
                events.push({
                  type: "audio",
                  chunk: {
                    data: new Uint8Array(params.replyAudioBytes ?? 160),
                    encoding: profile.encoding,
                    sampleRate: profile.sampleRate,
                    timestampMs: 0,
                  },
                });
                events.push({ type: "done", characterCount: 0 });
              },
              cancel: async () => {
                cancels += 1;
                hasPendingText = false;
              },
              events,
              close: async () => events.close(),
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
    modelStallTiming: { firstEventMs: 50, idleMs: 50 },
    toolSources: params.toolSources ?? { webSearch: null, mcpServers: [], calendar: null },
    preparedGreeting: params.preparedGreeting ?? null,
    // Longer than any test runs unless a test sets it, so it never retries a reply by surprise.
    replyWatchdogMs: params.replyWatchdogMs ?? 10_000,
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
    transcriberLanguages,
    hangups: () => hangups,
    audioWrites: () => audioWrites,
    transcriberOpened: () => transcriberOpened,
    transcriberOpens: () => transcriberOpens,
    /** The transcriber's connection closes on its own, mid-call, as Sarvam's did. */
    dropTranscriber() {
      transcripts.close();
    },
    /** The caller says something and stops talking, `atMs` into the caller's audio. */
    say(text: string, atMs = 0) {
      transcripts.push({ type: "final", text, timestampMs: atMs, audioDurationMs: 500 });
      transcripts.push({ type: "turn_end", timestampMs: atMs + 1 });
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
    /** One 20ms frame of caller audio, as carriers send all through a call, silence included. */
    callerAudio() {
      media.push({
        type: "audio",
        chunk: {
          data: new Uint8Array(160),
          encoding: profile.encoding,
          sampleRate: profile.sampleRate,
          timestampMs: 0,
        },
      });
    },
    /** The transcriber hears the caller start, `atMs` into the caller's audio. */
    speechStarted(atMs: number) {
      transcripts.push({ type: "speech_started", timestampMs: atMs });
    },
    /** Words so far of an utterance the caller has not finished. */
    partial(text: string, atMs: number) {
      transcripts.push({ type: "partial", text, timestampMs: atMs });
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

test("a transcriber that closes mid-call is reopened, so the agent still hears the caller", async () => {
  // A live Vobiz call went deaf after 34 seconds: Sarvam closed its socket with an
  // ordinary code, the stream ended quietly, and nothing the caller said for the next 85
  // seconds was heard.
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Ji, boliye." },
        { type: "done", reason: "stop" },
      ],
      [
        { type: "text_delta", text: "Mera naam Aarti hai." },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("Hello?");
  await until(() => call.requests.length === 1, "the first answer");
  call.dropTranscriber();
  await until(() => call.transcriberOpens() === 2, "the transcriber to be reopened");
  call.say("Aapka naam kya hai?");
  await until(() => call.requests.length === 2, "the question after the reconnect");
  call.endStream();
  await call.outcome;

  const last = call.requests[1]?.messages.at(-1);
  assert.equal(last?.role === "user" && last.content, "Aapka naam kya hai?");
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
    replies: [okReply],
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

/** A promise a test resolves when it chooses. */
type Gate = { readonly promise: Promise<void>; readonly resolve: () => void };

function openGate(): Gate {
  let resolveGate: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolveGate = resolve;
  });
  return { promise, resolve: () => resolveGate?.() };
}

/** A prepared greeting of `chunks` 20ms frames, complete. */
function preparedGreeting(chunks: number): PreparedAudio {
  const audio = new PreparedAudio();
  const profile = audioProfileFor("twilio");
  for (let index = 0; index < chunks; index += 1) {
    audio.push({
      data: new Uint8Array(160),
      encoding: profile.encoding,
      sampleRate: profile.sampleRate,
      timestampMs: 0,
    });
  }
  audio.finish(false);
  return audio;
}

test("a prepared greeting plays before the transcriber and synthesizer have opened", async () => {
  const gate = openGate();
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Hello, this is Vox.", allowModelHangup: false }),
    replies: [],
    preparedGreeting: preparedGreeting(3),
    openGate: gate.promise,
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  assert.equal(call.audioWrites(), 3);
  assert.equal(call.transcriberOpened(), false);

  gate.resolve();
  call.say("Hi.");
  await until(() => call.requests.length === 1, "the reply to the caller");
  call.endStream();
  await call.outcome;
  // Played from the prepared audio, so the synthesizer was never asked to say it, and the
  // model still knows it greeted.
  assert.equal(call.timeline.includes("say: Hello, this is Vox."), false);
  assert.deepEqual(call.requests[0]?.messages.slice(1, 3), [
    { role: "assistant", content: "Hello, this is Vox." },
    { role: "user", content: "Hi." },
  ]);
});

test("the caller talking over a prepared greeting interrupts it", async () => {
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Hello, this is Vox.", allowModelHangup: false }),
    replies: [],
    echoMarks: false,
    preparedGreeting: preparedGreeting(3),
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  call.say("Hi, who is this?");
  await until(() => call.clears() === 1, "the barge-in");

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.userInterruptedAgent, 1);
});

test("a prepared greeting that made no audio falls back to speaking it live", async () => {
  const failed = new PreparedAudio();
  failed.finish(true);
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Hello, this is Vox.", allowModelHangup: false }),
    replies: [],
    preparedGreeting: failed,
  });

  await until(() => call.timeline.includes("say: Hello, this is Vox."), "the live greeting");
  call.endStream();
  await call.outcome;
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

test("a reply too short to interrupt still stops the agent before it is answered", async () => {
  // One word is under `interruptionWordCount`, so it never interrupts mid-utterance. But
  // endpointing still ends the caller's turn on it, and answering without stopping the
  // agent queued the answer behind the rest of the old reply.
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
  call.say("Hello?");
  await until(() => call.requests.length === 2, "the model to be asked again");

  assert.equal(call.clears(), 1, "the rest of the old reply is cleared");
  assert.equal(call.cancels(), 1);
  const replies = call.requests[1]?.messages.filter((message) => message.role === "assistant");
  assert.ok(
    replies?.every((message) => message.content !== "Here is a fairly long answer."),
    "the model is not told the caller heard the whole reply",
  );

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.userInterruptedAgent, 1);
});

test("an interruption while the model is still streaming does not hang up", async () => {
  // Aborting the turn makes the response body throw. That used to end the call as a
  // provider failure, so talking over the agent hung up on the caller.
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [[{ type: "text_delta", text: "Here is the first part. " }]],
    echoMarks: false,
    holdFirstReplyOpen: true,
  });

  call.say("Tell me everything");
  await until(() => call.timeline.includes("say: Here is the first part."), "the first sentence");
  call.say("Wait, stop that");
  await until(() => call.requests.length === 2, "the model to answer the interruption");

  assert.equal(call.hangups(), 0);
  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.hangupReason, "caller_hangup");
});

test("a reply is spoken a sentence at a time, without its markdown", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "**Ji**, bilkul. " },
        { type: "text_delta", text: "Humare products:\n- ZeroDesk 🚀\n" },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("Products batao");
  await until(() => call.marks.length === 1, "the reply's mark");
  await call.settled();
  call.say("Aur batao");
  await until(() => call.requests.length === 2, "the model to be asked again");

  assert.deepEqual(call.timeline.slice(0, 2), [
    "say: Ji, bilkul.",
    "say:  Humare products: ZeroDesk",
  ]);
  const reply = call.requests[1]?.messages.find((message) => message.role === "assistant");
  assert.equal(reply?.content, "Ji, bilkul. Humare products: ZeroDesk");

  call.endStream();
  await call.outcome;
});

test("every request opens with the phone-call rules, in the agent's language", async () => {
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), primaryLanguage: "hi-IN" },
    replies: [okReply],
  });

  call.say("Hello");
  await until(() => call.requests.length === 1, "the model to be asked");
  call.endStream();
  await call.outcome;

  const system = call.requests[0]?.messages[0];
  assert.equal(system?.role, "system");
  const content = system?.role === "system" ? system.content : "";
  assert.match(content, /^You are on a live phone call\./);
  assert.match(content, /Speak Hindi unless the caller speaks another language/);
  assert.match(
    content,
    /You are a helpful agent\.\n\nToday is \w+day, \d{1,2} \w+ \d{4} \(UTC\)\./,
    "the agent's own prompt follows, then today's date",
  );
});

test("the welcome message is in the model's history, so it does not greet twice", async () => {
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Namaste, main Aarti.", allowModelHangup: false }),
    replies: [okReply],
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  await call.settled();
  call.say("Haan, boliye");
  await until(() => call.requests.length === 1, "the model to be asked");
  call.endStream();
  await call.outcome;

  const conversation = call.requests[0]?.messages.slice(1);
  assert.deepEqual(conversation, [
    { role: "assistant", content: "Namaste, main Aarti." },
    { role: "user", content: "Haan, boliye" },
  ]);
  assert.ok(
    persisted.some((turn) => turn.role === "agent" && turn.text === "Namaste, main Aarti."),
    "the greeting is in the transcript too",
  );
});

test("a reply's latency is recorded even though its audio arrives after generation ends", async () => {
  // The model finishes before the voice's first audio, so taking the latency at that
  // moment found no audio, and no turn ever had one.
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Latency check reply." },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("Measure this one");
  await until(
    () => persisted.some((turn) => turn.text === "Latency check reply."),
    "the reply to be persisted",
  );
  call.endStream();
  await call.outcome;

  const reply = persisted.find((turn) => turn.text === "Latency check reply.");
  assert.ok(reply?.latency !== undefined, "the reply carries a complete latency");
});

test("the voice's gender reaches the model as a grammar rule", async () => {
  const config = withConversation({ allowModelHangup: false });
  const call = fakeCall({
    config: { ...config, synthesizer: { ...config.synthesizer, voiceGender: "female" } },
    replies: [okReply],
  });

  call.say("Hello");
  await until(() => call.requests.length === 1, "the model to be asked");
  call.endStream();
  await call.outcome;

  const system = call.requests[0]?.messages[0];
  assert.match(system?.role === "system" ? system.content : "", /Use feminine forms for yourself/);
});

test("with a search key the agent is offered web_search, and its results reach the next reply", async () => {
  const queries: string[] = [];
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Ek second, main dekhti hoon. " },
        toolCall("web_search", { query: "Mumbai weather today" }),
        done,
      ],
      [
        { type: "text_delta", text: "Aaj Mumbai mein baarish hai." },
        { type: "done", reason: "stop" },
      ],
    ],
    toolSources: {
      mcpServers: [],
      calendar: null,
      webSearch: {
        credentials: { apiKey: "exa-key" },
        adapter: {
          providerId: "exa",
          search: async ({ query }) => {
            queries.push(query);
            return ok([
              { title: "Weather", url: "https://w.example", snippet: "Heavy rain in Mumbai." },
            ]);
          },
        },
      },
    },
  });

  call.say("Mumbai ka mausam kaisa hai?");
  await until(() => call.requests.length === 2, "the model to answer with the results");
  await until(
    () => call.timeline.some((entry) => entry.endsWith("Aaj Mumbai mein baarish hai.")),
    "the answer",
  );
  call.endStream();
  await call.outcome;

  assert.ok(call.requests[0]?.tools?.some((tool) => tool.name === "web_search"));
  assert.deepEqual(queries, ["Mumbai weather today"]);
  const result = call.requests[1]?.messages.find((message) => message.role === "tool");
  assert.match(
    result?.role === "tool" ? result.content : "",
    /^1\. Weather: Heavy rain in Mumbai\.\nAnswer only from these results\./,
  );
  assert.equal(
    call.timeline[0],
    "say: Ek second, main dekhti hoon.",
    "the agent spoke before searching",
  );
  assert.equal(
    call.timeline.filter((entry) => entry.includes("अभी देखते हैं")).length,
    0,
    "no filler is added when the model already spoke",
  );
  const system = call.requests[0]?.messages[0];
  const rules = system?.role === "system" ? system.content : "";
  assert.match(rules, /one moment, let me check/);
  assert.match(rules, /search the web before saying you do not know/);
  assert.match(rules, /Never guess or work out a number, date or name/);
});

test("a model that goes straight to a search gets a filler said for it, once", async () => {
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), primaryLanguage: "hi-IN" },
    replies: [
      [
        toolCall("web_search", { query: "FuturixAI founder" }),
        {
          type: "tool_call",
          call: { id: "call-2", name: "web_search", argumentsJson: '{"query":"x"}' },
        },
        done,
      ],
      [
        { type: "text_delta", text: "Rudransh Agnihotri founder hain." },
        { type: "done", reason: "stop" },
      ],
    ],
    toolSources: {
      mcpServers: [],
      calendar: null,
      webSearch: {
        credentials: { apiKey: "exa-key" },
        adapter: { providerId: "exa", search: async () => ok([]) },
      },
    },
  });

  call.say("Founder kaun hai?");
  await until(() => call.requests.length === 2, "the model to answer");
  call.endStream();
  await call.outcome;

  assert.deepEqual(
    call.timeline.filter((entry) => entry.startsWith("say: एक पल")),
    ["say: एक पल, अभी देखते हैं।"],
  );
});

test("with a calendar the agent can check free times and book one, in the calendar's zone", async () => {
  const bookings: unknown[] = [];
  const call = fakeCall({
    config: {
      ...withConversation({ allowModelHangup: false }),
      calendar: { provider: "cal-com", eventTypeId: "42", timeZone: "Asia/Kolkata" },
    },
    replies: [
      [toolCall("check_availability", { from_date: "2099-01-05", to_date: "2099-01-05" }), done],
      [
        { type: "text_delta", text: "Monday at ten works. " },
        { type: "done", reason: "stop" },
      ],
      [
        {
          type: "tool_call",
          call: {
            id: "call-book",
            name: "book_appointment",
            argumentsJson: JSON.stringify({
              start: "2099-01-05T04:30:00Z",
              name: "Priya",
              email: "priya@example.com",
            }),
          },
        },
        done,
      ],
      [
        { type: "text_delta", text: "Done, you are booked." },
        { type: "done", reason: "stop" },
      ],
    ],
    toolSources: {
      webSearch: null,
      mcpServers: [],
      calendar: {
        credentials: { apiKey: "cal_key" },
        eventTypeId: "42",
        timeZone: "Asia/Kolkata",
        schedule: undefined,
        adapter: {
          providerId: "cal-com",
          listEventTypes: async () => ok([]),
          availableTimes: async () => ok(["2099-01-05T04:30:00Z"]),
          book: async (request) => {
            bookings.push({
              start: request.start,
              attendee: request.attendee,
              eventTypeId: request.eventTypeId,
            });
            return ok({ start: request.start });
          },
        },
      },
    },
  });

  call.say("Kal ek demo book karna hai");
  await until(() => call.requests.length === 2, "the model to read the free times");
  call.say("Haan, Priya, priya@example.com");
  await until(() => call.requests.length === 4, "the model to hear the booking");
  call.endStream();
  await call.outcome;

  const offered = call.requests[0]?.tools?.map((tool) => tool.name) ?? [];
  assert.ok(offered.includes("check_availability") && offered.includes("book_appointment"));
  const times = call.requests[1]?.messages.find((message) => message.role === "tool");
  assert.match(
    times?.role === "tool" ? times.content : "",
    /Mon, 5 Jan, 10:00 am \(book with start=2099-01-05T04:30:00Z\)/,
  );
  assert.deepEqual(bookings, [
    {
      start: "2099-01-05T04:30:00Z",
      eventTypeId: "42",
      // The number the call reached, kept although the caller gave none.
      attendee: {
        name: "Priya",
        email: "priya@example.com",
        phone: "+918766315644",
        timeZone: "Asia/Kolkata",
      },
    },
  ]);
  const system = call.requests[0]?.messages[0];
  assert.match(
    system?.role === "system" ? system.content : "",
    /Today is \w+day, \d{1,2} \w+ \d{4} \(Asia\/Kolkata\)\./,
  );
  const confirmation = call.requests[3]?.messages.findLast((message) => message.role === "tool");
  assert.match(
    confirmation?.role === "tool" ? confirmation.content : "",
    /^Booked for Mon, 5 Jan, 10:00 am/,
  );
});

test("without a search key no web_search is offered, even with search turned on", async () => {
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), webSearch: true },
    replies: [okReply],
  });
  call.say("Hello");
  await until(() => call.requests.length === 1, "the model to be asked");
  call.endStream();
  await call.outcome;
  assert.equal(call.requests[0]?.tools, undefined);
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

test("a model that sends nothing is asked again, and the caller hears the second answer", async () => {
  // On a live call the model never answered, the caller heard sixteen seconds of
  // silence, and nothing was logged because nothing had failed.
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [{ type: "text_delta", text: "Never sent." }],
      [
        { type: "text_delta", text: "Here you go." },
        { type: "done", reason: "stop" },
      ],
    ],
    stallReplies: [0],
  });

  call.say("Are you there?");
  await until(() => call.timeline.includes("say: Here you go."), "the second answer");

  assert.equal(call.requests.length, 2);
  assert.equal(call.timeline.includes("say: Never sent."), false);
  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.hangupReason, "caller_hangup");
});

test("an empty reply is asked again rather than left as silence", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [{ type: "done", reason: "length" }],
      [
        { type: "text_delta", text: "Sure, here it is." },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("Tell me the price");
  await until(() => call.timeline.includes("say: Sure, here it is."), "the second answer");
  call.endStream();
  await call.outcome;
});

test("a model that fails twice gets the caller asked to repeat, and the call goes on", async () => {
  // A model failure used to hang up on the caller at once.
  const failure: LlmEvent = {
    type: "error",
    error: appError("provider_error", "sarvam returned 503: busy", { retryable: true }),
  };
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), primaryLanguage: "hi-IN" },
    replies: [[failure], [failure]],
  });

  call.say("Mujhe ek appointment chahiye");
  const line = "माफ़ कीजिए, क्या आप एक बार फिर से बता सकते हैं?";
  await until(() => call.timeline.includes(`say: ${line}`), "the recovery line");

  assert.equal(call.hangups(), 0);
  call.say("Kal subah");
  await until(() => call.requests.length === 3, "the next turn to be answered");
  const history = call.requests[2]?.messages.slice(1);
  assert.deepEqual(history?.slice(-2), [
    { role: "assistant", content: line },
    { role: "user", content: "Kal subah" },
  ]);

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.hangupReason, "caller_hangup");
});

test("a model that keeps failing ends the call after three turns", async () => {
  const failure: LlmEvent = {
    type: "error",
    error: appError("provider_error", "sarvam returned 503: busy", { retryable: true }),
  };
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: Array.from({ length: 6 }, () => [failure]),
  });

  call.say("Hello");
  await until(() => call.requests.length === 2, "the first turn");
  await call.settled();
  call.say("Hello?");
  await until(() => call.requests.length === 4, "the second turn");
  await call.settled();
  call.say("Is anyone there?");

  const outcome = await call.outcome;
  assert.equal(outcome.hangupReason, "provider_failure");
  assert.equal(call.requests.length, 6);
});

test("a rejected key ends the call at once, since asking again cannot help", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        {
          type: "error",
          error: appError("credential_missing", "sarvam rejected the credentials.", {
            retryable: false,
          }),
        },
      ],
    ],
  });

  call.say("Hello");
  const outcome = await call.outcome;
  assert.equal(outcome.hangupReason, "provider_failure");
  assert.equal(call.requests.length, 1);
});

test("the answer after a tool call is in history, so the model knows it answered", async () => {
  // It never was: the turn's history entry was the tool request alone, and on the next
  // turn the model answered the earlier question again.
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), additionalLanguages: ["hi-IN"] },
    replies: [
      [toolCall("switch_language", { language: "hi-IN" }), done],
      [
        { type: "text_delta", text: "Ab main Hindi mein baat karungi." },
        { type: "done", reason: "stop" },
      ],
      okReply,
    ],
  });

  call.say("Hindi mein baat kijiye");
  await until(
    () => call.timeline.includes("say: Ab main Hindi mein baat karungi."),
    "the answer after the tool",
  );
  await call.settled();
  call.say("Theek hai");
  await until(() => call.requests.length === 3, "the next turn");

  const history = call.requests[2]?.messages.slice(1) ?? [];
  assert.deepEqual(history.slice(-2), [
    { role: "assistant", content: "Ab main Hindi mein baat karungi." },
    { role: "user", content: "Theek hai" },
  ]);
  call.endStream();
  await call.outcome;
});

test("a language switch opens the voice and the transcriber again in the new language", async () => {
  // Before, only the model's instructions changed: the voice read English in the Hindi
  // voice it opened with, and the transcriber went on listening for Hindi.
  const base = withConversation({ allowModelHangup: false });
  const call = fakeCall({
    config: {
      ...base,
      primaryLanguage: "hi-IN",
      additionalLanguages: ["en-IN"],
      transcriber: { ...base.transcriber, language: "hi-IN", languageHints: ["hi-IN"] },
    },
    replies: [
      [toolCall("switch_language", { language: "en-IN" }), done],
      [
        { type: "text_delta", text: "Sure, let's speak English." },
        { type: "done", reason: "stop" },
      ],
      [
        { type: "text_delta", text: "Tuesday at ten is free." },
        { type: "done", reason: "stop" },
      ],
      // A second switch to the language already in use opens nothing again.
      [toolCall("switch_language", { language: "en-IN" }), done],
      okReply,
    ],
  });

  call.say("Can we speak English?");
  await until(() => call.timeline.includes("say: Sure, let's speak English."), "the reply");
  await call.settled();
  assert.deepEqual(call.synthesizerLanguages, ["hi-IN", "en-IN"]);
  assert.deepEqual(call.transcriberLanguages, ["hi-IN", "en-IN"]);

  // The caller is heard through the new transcriber, and answered in the new voice.
  call.say("Is Tuesday free?");
  await until(() => call.timeline.includes("say: Tuesday at ten is free."), "the next answer");
  assert.equal(call.transcriberOpens(), 2, "a switch is not counted as a dropped transcriber");

  call.say("English please");
  await until(() => call.requests.length === 5, "the repeated switch");
  await call.settled();
  assert.deepEqual(call.synthesizerLanguages, ["hi-IN", "en-IN"]);
  assert.deepEqual(call.transcriberLanguages, ["hi-IN", "en-IN"]);
  call.endStream();
  await call.outcome;
});

/** Four seconds of 8kHz μ-law, so the agent is plainly mid-reply when the caller speaks. */
const fourSecondsOfAudio = 8 * 4_000;

test("«हाँ जी» mid-reply lets the agent finish, and is answered once it has", async () => {
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), primaryLanguage: "hi-IN" },
    replies: [
      [
        { type: "text_delta", text: "Hamare teen plan hain, main ek ek karke batati hoon." },
        { type: "done", reason: "stop" },
      ],
      okReply,
    ],
    echoMarks: false,
    replyAudioBytes: fourSecondsOfAudio,
  });

  call.say("Plans batao");
  await until(() => call.marks.length === 1, "the reply's mark");
  await call.settled();
  call.say("हाँ जी");
  await call.settled();

  assert.equal(call.clears(), 0, "the reply is not cut off");
  assert.equal(call.requests.length, 1, "nor answered while it plays");

  call.reachLastMark();
  await until(() => call.requests.length === 2, "the acknowledgement to be answered");
  assert.deepEqual(call.requests[1]?.messages.at(-1), { role: "user", content: "हाँ जी" });

  call.endStream();
  const outcome = await call.outcome;
  assert.equal(outcome.userInterruptedAgent, 0);
});

test("an acknowledgement followed by a question is answered as one turn", async () => {
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), primaryLanguage: "hi-IN" },
    replies: [
      [
        { type: "text_delta", text: "Hamare teen plan hain, main ek ek karke batati hoon." },
        { type: "done", reason: "stop" },
      ],
      okReply,
    ],
    echoMarks: false,
    replyAudioBytes: fourSecondsOfAudio,
  });

  call.say("Plans batao");
  await until(() => call.marks.length === 1, "the reply's mark");
  await call.settled();
  call.say("हाँ जी");
  await call.settled();
  call.say("Sabse sasta kaunsa hai?");
  await until(() => call.requests.length === 2, "the question to be answered");

  assert.equal(call.clears(), 1, "a real question still stops the agent");
  assert.deepEqual(call.requests[1]?.messages.at(-1), {
    role: "user",
    content: "हाँ जी Sabse sasta kaunsa hai?",
  });
  call.endStream();
  await call.outcome;
});

test("a reply held by the interruption backoff is spoken while caller audio keeps arriving", async () => {
  // On a live call the caller said «सर» over the agent and heard nothing until they spoke
  // again: the backoff's timer was cleared by the next frame of caller audio, as every
  // silence timer is, and the reply waiting on it never started.
  const call = fakeCall({
    config: {
      ...withConversation({ allowModelHangup: false, interruptionBackoffMs: 300 }),
      primaryLanguage: "hi-IN",
    },
    replies: [
      [
        { type: "text_delta", text: "Main FuturixAI se baat kar rahi hoon." },
        { type: "done", reason: "stop" },
      ],
      [
        { type: "text_delta", text: "Ji, aapka role kya hai?" },
        { type: "done", reason: "stop" },
      ],
    ],
    echoMarks: false,
    replyAudioBytes: fourSecondsOfAudio,
  });

  call.say("Haan boliye");
  await until(() => call.marks.length === 1, "the first reply's mark");
  await call.settled();
  call.say("सर");
  await until(() => call.clears() === 1, "the caller to cut the agent off");

  // A frame every 20ms for longer than the backoff, as the carrier keeps sending.
  for (let frame = 0; frame < 25; frame += 1) {
    call.callerAudio();
    // eslint-disable-next-line no-await-in-loop -- frames arrive one after another
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  await until(() => call.requests.length === 2, "the reply to «सर»");
  assert.deepEqual(call.requests[1]?.messages.at(-1), { role: "user", content: "सर" });
  call.endStream();
  await call.outcome;
});

test("a caller who talks over a reply mid-sentence is answered once they finish", async () => {
  const call = fakeCall({
    config: { ...withConversation({ allowModelHangup: false }), primaryLanguage: "hi-IN" },
    replies: [
      [
        {
          type: "text_delta",
          text: "Ji, main samajh gayi. Hamare applications aapke tools se jud sakte hain.",
        },
        { type: "done", reason: "stop" },
      ],
      [
        { type: "text_delta", text: "Ji, main aapko saaf sun pa rahi hoon." },
        { type: "done", reason: "stop" },
      ],
    ],
    echoMarks: false,
    replyAudioBytes: fourSecondsOfAudio,
  });

  call.say("Haan boliye", 40_000);
  await until(() => call.marks.length === 1, "the first reply's mark");
  await call.settled();
  call.speechStarted(52_000);
  call.partial("हाँ, मैं आपकी", 52_300);
  await until(() => call.clears() === 1, "the barge-in on the partial");
  call.partial("हाँ, मैं आपकी आवाज़ साफ़ सुन पा रहा हूँ", 53_000);
  call.say("हाँ, मैं आपकी आवाज़ साफ़ सुन पा रहा हूँ, आप मेरी आवाज़ सुन पा रही हैं।", 54_000);
  await until(
    () => call.timeline.includes("say: Ji, main aapko saaf sun pa rahi hoon."),
    "the answer to be spoken",
  );
  call.endStream();
  await call.outcome;
});

test("a reply stuck on its way to the caller is started again", async () => {
  // A live call answered nothing for 80 seconds after the caller's turn and logged nothing.
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "This never gets through." },
        { type: "done", reason: "stop" },
      ],
      [
        { type: "text_delta", text: "Yes, I can hear you." },
        { type: "done", reason: "stop" },
      ],
    ],
    hangingSpeaks: [0],
    replyWatchdogMs: 100,
  });

  call.say("Can you hear me?");
  await until(() => call.timeline.includes("say: Yes, I can hear you."), "the retried reply");
  assert.equal(call.requests.length, 2);
  assert.deepEqual(call.requests[1]?.messages.at(-1), {
    role: "user",
    content: "Can you hear me?",
  });
  call.endStream();
  await call.outcome;
});

test("a reply stuck twice gives way to asking the caller to say it again", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [okReply, okReply],
    hangingSpeaks: [0, 1],
    replyWatchdogMs: 100,
  });

  call.say("Can you hear me?");
  await until(
    () => call.timeline.includes("say: Sorry, could you say that again?"),
    "the recovery line",
  );
  assert.equal(call.requests.length, 2, "retried once, not forever");
  call.endStream();
  await call.outcome;
});

test("a reply the caller heard is not started again", async () => {
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false }),
    replies: [okReply],
    replyWatchdogMs: 100,
  });

  call.say("Hello?");
  await until(() => call.timeline.includes("say: Okay."), "the reply");
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(call.requests.length, 1);
  call.endStream();
  await call.outcome;
});

test("a reply after an interruption is not held when no backoff is configured", async () => {
  // The interruption is stamped in caller-audio time, which ran almost a second ahead of the
  // session clock on a live call, so every reply after one waited that long for nothing.
  const call = fakeCall({
    config: withConversation({ allowModelHangup: false, interruptionBackoffMs: 0 }),
    replies: [
      [
        { type: "text_delta", text: "Let me tell you about our plans." },
        { type: "done", reason: "stop" },
      ],
      okReply,
    ],
    echoMarks: false,
    replyAudioBytes: fourSecondsOfAudio,
  });

  call.say("Tell me more");
  await until(() => call.marks.length === 1, "the first reply's mark");
  await call.settled();
  // Stamped 5 seconds into caller audio, far ahead of the session clock.
  call.say("Wait, how much is it?", 5_000);
  await until(() => call.requests.length === 2, "the reply to the interruption");
  call.endStream();
  await call.outcome;
});

test("«हेलो» over the greeting is not answered with a second introduction", async () => {
  const call = fakeCall({
    config: {
      ...withConversation({
        welcomeMessage: "नमस्ते! मैं FuturixAI की तरफ़ से बात कर रही हूँ।",
        allowModelHangup: false,
      }),
      primaryLanguage: "hi-IN",
    },
    replies: [okReply],
    echoMarks: false,
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  call.say("हेलो");
  await call.settled();
  assert.equal(call.requests.length, 0, "the greeting already answers a hello");
  assert.equal(call.clears(), 0, "and it is not cut off for one");

  call.reachLastMark();
  await call.settled();
  call.say("हाँ जी, बताइए");
  await until(() => call.requests.length === 1, "the caller's answer");
  const users = call.requests[0]?.messages.filter((message) => message.role === "user");
  assert.deepEqual(users, [{ role: "user", content: "हाँ जी, बताइए" }]);
  call.endStream();
  await call.outcome;
});

test("«हेलो» after the greeting has finished is answered", async () => {
  // Said into silence, a hello is the caller asking whether anyone is there.
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Hi, this is Vox.", allowModelHangup: false }),
    replies: [okReply],
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  await call.settled();
  call.say("Hello?");
  await until(() => call.requests.length === 1, "the hello to be answered");
  call.endStream();
  await call.outcome;
});

test("a call's usage is recorded by provider, for pricing", async () => {
  const call = fakeCall({
    config: withConversation({ welcomeMessage: "Hello there.", allowModelHangup: false }),
    replies: [
      [
        { type: "text_delta", text: "Sure, happy to help." },
        { type: "done", reason: "stop", usage: { promptTokens: 900, completionTokens: 12 } },
      ],
    ],
  });

  await until(() => call.marks.length === 1, "the greeting's mark");
  call.say("Can you help me?");
  await until(() => call.timeline.includes("say: Sure, happy to help."), "the reply");
  call.endStream();
  const outcome = await call.outcome;

  assert.equal(outcome.usage.llmInputTokens, 900);
  assert.equal(outcome.usage.llmOutputTokens, 12);
  // The greeting and the reply, as they were sent to the voice.
  assert.equal(outcome.usage.ttsCharacters, "Hello there.".length + "Sure, happy to help.".length);
  assert.deepEqual(outcome.usage.providers, {
    stt: defaultAgentConfig.transcriber.provider,
    llm: defaultAgentConfig.llm.provider,
    tts: defaultAgentConfig.synthesizer.provider,
    telephony: defaultAgentConfig.telephonyProvider,
  });
});

test("a second round of tools is run rather than dropped into silence", async () => {
  const call = fakeCall({
    config: {
      ...withConversation({ allowModelHangup: false }),
      additionalLanguages: ["hi-IN", "ta-IN"],
    },
    replies: [
      [toolCall("switch_language", { language: "hi-IN" }), done],
      [toolCall("switch_language", { language: "ta-IN" }), done],
      [
        { type: "text_delta", text: "Done switching." },
        { type: "done", reason: "stop" },
      ],
    ],
  });

  call.say("Switch twice");
  await until(() => call.timeline.includes("say: Done switching."), "the answer");
  assert.equal(call.requests.length, 3);
  call.endStream();
  await call.outcome;
});
