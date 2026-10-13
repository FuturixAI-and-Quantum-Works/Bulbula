/**
 * Seed data for the call history, call detail, and analytics surfaces.
 *
 * Development only. Its job is to make those three pages reviewable in a browser,
 * which an empty table cannot do: a dense table proves nothing about density until it
 * is dense, and a latency breakdown proves nothing until one stage is visibly the
 * slow one.
 *
 * ## Idempotent by construction
 *
 * Every id is derived from a fixed namespace rather than random, so a re-run deletes
 * exactly what it wrote and writes it again. That matters because the alternative —
 * random ids — accumulates a new set of calls on every run and makes "is the table
 * right?" unanswerable. Deletes are scoped to the two seeded workspaces and never
 * touch auth tables.
 *
 * ## The cross-tenant fixture
 *
 * Two calls go into a second workspace with an agent named `SHOULD-NOT-LEAK`. They
 * exist so that "the queries are workspace-scoped" is something a reviewer can check
 * rather than take on trust: if either ever appears while viewing Acme Support, a
 * query is missing its filter.
 *
 * ## Volume and target
 *
 * With no arguments it writes the original 45 hand-spread calls over 30 days into the
 * database named by `.env`. To make a chart-sized history, ask for more:
 *
 *   DATABASE_URL=postgresql://localhost/scratch node scripts/seed-calls.mjs --calls 600 --days 45
 *
 * `--calls` and `--days` scale the history, `DATABASE_URL` overrides `.env` so a scratch
 * copy can be seeded without touching the shared dev database, and `--no-rollup` skips
 * the `daily_usage` rows so the worker's own rollup job can write them (or so the
 * "not processed yet" state can be looked at).
 *
 * Run with `node scripts/seed-calls.mjs`.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

/*
 * `pg` is a dependency of `@voxai/db`, not of the root, so a plain `require("pg")`
 * from this directory finds nothing. Resolved through that package's own
 * `node_modules` rather than through the pnpm store directly — `check-theme.mjs`
 * hardcodes a store path with a version in it, which breaks on every bump; this form
 * follows the workspace link and keeps working.
 */
const require = createRequire(new URL("../packages/db/", import.meta.url));
const pg = require("pg");

const ACME_WORKSPACE = "9a709377-b39c-452a-92c1-31d90186a638";
const OTHER_WORKSPACE = "19046ad7-b82f-46fd-90da-a631e2cd135b";

/**
 * A deterministic uuid from a label.
 *
 * A hash rather than `randomUUID`, so every row this script writes has the same id on
 * every run. That is what makes the delete-then-insert above exact, and it also means
 * a reviewer can bookmark a call's URL and still reach it after a re-seed.
 */
function id(label) {
  const hex = createHash("sha256").update(`voxai-seed:${label}`).digest("hex");
  // Formatted as a v4 uuid: the version and variant nibbles are forced so Postgres
  // and Zod's `.uuid()` both accept it.
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

/** A seeded PRNG, so "random" variation is identical on every run. */
function makeRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}
const random = makeRandom(20260826);

/** `--calls 600`, `--days 45`, `--no-rollup`. Unknown flags fail loudly rather than being ignored. */
function parseOptions(argv) {
  const options = { calls: null, days: 30, rollup: true };
  for (let position = 0; position < argv.length; position += 1) {
    const flag = argv[position];
    if (flag === "--no-rollup") {
      options.rollup = false;
    } else if (flag === "--calls" || flag === "--days") {
      const value = Number(argv[position + 1]);
      if (!Number.isInteger(value) || value < 1) throw new Error(`${flag} needs a positive integer`);
      options[flag.slice(2)] = value;
      position += 1;
    } else {
      throw new Error(`Unknown option ${flag}`);
    }
  }
  return options;
}
const options = parseOptions(process.argv.slice(2));

const pick = (list) => list[Math.floor(random() * list.length)];
const between = (low, high) => Math.floor(random() * (high - low + 1)) + low;

const AGENTS = [
  { key: "order-support", name: "Order Support" },
  { key: "appointment-reminder", name: "Appointment Reminder" },
  { key: "lead-qualifier", name: "Lead Qualifier" },
  { key: "payment-collection", name: "Payment Collection" },
];

/** A valid `AgentConfig`, matching `defaultAgentConfig` in `@voxai/core`. */
const AGENT_CONFIG = {
  transcriber: {
    provider: "deepgram",
    model: "nova-3",
    language: "en-US",
    languageHints: [],
    keywords: [],
    endpointingMs: 200,
    vadThreshold: 0.5,
    vadPrefixPaddingMs: 300,
    noiseReduction: false,
  },
  llm: {
    provider: "openai",
    model: "gpt-4.1-mini",
    maxTokens: 250,
    temperature: 0.2,
    topP: 0.9,
    presencePenalty: 0,
    frequencyPenalty: 0,
  },
  synthesizer: {
    provider: "elevenlabs",
    model: "eleven_turbo_v2_5",
    voiceId: "",
    stream: true,
    bufferSize: 220,
    speed: 1,
    caching: true,
  },
  conversation: {
    welcomeMessage: "",
    welcomeMessageDelayMs: 0,
    discardPreWelcomeUtterance: false,
    interruptionWordCount: 2,
    interruptionBackoffMs: 0,
    incrementalDelayMs: 300,
    hangupAfterSilenceSec: 15,
    maxDurationSec: 300,
    allowModelHangup: true,
    checkIfUserOnline: true,
    userOnlineAfterSec: 10,
    backchanneling: false,
    backchannelingStartDelaySec: 5,
    backchannelingGapSec: 5,
    useFillers: false,
    voicemailDetection: false,
    voicemailDetectionWindowSec: 30,
    voicemailCheckIntervalSec: 7,
    voicemailMinWords: 7,
    dtmfEnabled: false,
    autoReschedule: false,
  },
  telephonyProvider: "twilio",
  primaryLanguage: "en-US",
  additionalLanguages: [],
  knowledgeBaseIds: [],
  toolIds: [],
};

const CALLER_NUMBERS = [
  "+14155550142",
  "+14155550188",
  "+442071838750",
  "+919820098200",
  "+14085550117",
  "+61285550163",
  "+14155550142",
  "+919820098200",
];
const OUR_NUMBERS = ["+14155550100", "+442071838700", "+919820098100"];

/**
 * Real conversations, per agent purpose.
 *
 * Written out rather than generated, because this is the part that decides whether the
 * transcript surface can be judged at all: a page of "turn 1 / turn 2" tells you
 * nothing about how a real transcript reads, how a long turn wraps, or whether an
 * interruption marker lands in the right place.
 */
const SCRIPTS = {
  "order-support": [
    ["system", "Call connected to +1 415 555 0142."],
    ["agent", "Hi, this is Ada from Northwind Support. How can I help today?"],
    ["user", "Yeah, hi. I ordered a desk lamp about two weeks ago and it still hasn't turned up."],
    ["agent", "Sorry about that. Let me pull up the order — can I take the order number?"],
    ["user", "It's, uh, hold on. Four four nine two one."],
    ["tool", "lookup_order"],
    ["agent", "Thanks. That one shipped Monday and it's due Thursday. I can send you the tracking"],
    ["user", "Thursday's fine, thanks."],
    ["agent", "Great. I'll text the tracking link to this number now. Anything else?"],
    ["user", "No, that's it. Cheers."],
    ["agent", "Thanks for calling. Have a good day."],
  ],
  "appointment-reminder": [
    ["system", "Call connected to +44 20 7183 8750."],
    ["agent", "Hello, this is a reminder from Bellwood Dental about your appointment tomorrow at half two. Can you still make it?"],
    ["user", "Tomorrow? I thought it was Friday."],
    ["agent", "Let me check that for you."],
    ["tool", "lookup_appointment"],
    ["agent", "It's tomorrow, Thursday the twenty-seventh, at two thirty with Doctor Mensah."],
    ["user", "Ah. No, I can't do tomorrow, I'm at work until six."],
    ["agent", "No problem. I can move you to Friday at four fifteen, or Monday morning at nine. Which suits?"],
    ["user", "Friday at four fifteen, please."],
    ["tool", "reschedule_appointment"],
    ["agent", "Done, you're booked for Friday at four fifteen. You'll get a text confirming it."],
    ["user", "Lovely, thank you."],
    ["agent", "Thanks. See you Friday."],
  ],
  "lead-qualifier": [
    ["system", "Call connected to +91 98200 98200."],
    ["agent", "Hi, this is Priya calling from Meridian Cloud. You downloaded our migration guide last week — is now an alright time for two quick questions?"],
    ["user", "Sure, go ahead."],
    ["agent", "Thanks. Roughly how many servers are you looking to move?"],
    ["user", "It's about forty, maybe forty-five. Mostly database boxes."],
    ["agent", "Got it. And is there a timeline you're working to?"],
    ["user", "We want it done before the end of the quarter, so, two months?"],
    ["agent", "That's workable. One more — are you the person who'd sign off on that, or is there someone"],
    ["user", "No, that'd be our CTO, Ravi. I just do the evaluation."],
    ["agent", "Understood. I'll send you a summary you can forward to Ravi, and I'll include our forty-server pricing so he has the number up front."],
    ["user", "That'd be useful, yeah. My email's on the download form."],
    ["agent", "Perfect, I'll use that. Thanks for your time."],
  ],
  "payment-collection": [
    ["system", "Call connected to +1 408 555 0117."],
    ["agent", "Hello, this is Sam calling from Harbour Finance about the account ending three one two. Am I speaking with the account holder?"],
    ["user", "Speaking, yeah."],
    ["agent", "Thanks. There's an outstanding balance of two hundred and eighteen dollars, which was due on the fifteenth. Are you able to settle that today?"],
    ["user", "I know, I've been meaning to call. Money's been tight this month."],
    ["agent", "That's alright, and thanks for telling me. I can set up a payment plan instead — would splitting it over three months work better?"],
    ["user", "Three months, so about seventy a month?"],
    ["agent", "Seventy-two sixty-seven, on the fifteenth of each month."],
    ["tool", "create_payment_plan"],
    ["agent", "That's set up. First payment is the fifteenth of next month, and I've emailed you the schedule."],
    ["user", "Okay. Thanks for being decent about it."],
    ["agent", "Not a problem at all. Have a good evening."],
  ],
};

const TOOL_RESULTS = {
  lookup_order: { arguments: { orderId: "44921" }, result: { status: "shipped", eta: "Thursday" } },
  lookup_appointment: {
    arguments: { patientId: "BW-8812" },
    result: { date: "2026-08-27", time: "14:30", clinician: "Dr Mensah" },
  },
  reschedule_appointment: {
    arguments: { patientId: "BW-8812", to: "2026-08-28T16:15:00Z" },
    result: { confirmed: true },
  },
  create_payment_plan: {
    arguments: { accountId: "HF-312", months: 3 },
    // Deliberately slow: a three-second tool call is silence the caller heard, and the
    // detail page tones it to say so.
    result: { planId: "PP-99120", monthly: 7267 },
    durationMs: 3200,
  },
};

/** Extra response time for calls placed 9 to 12 days ago. */
function slowWeekPenalty(createdAt) {
  const daysAgo = (Date.now() - createdAt.getTime()) / 86_400_000;
  return daysAgo >= 9 && daysAgo < 12 ? 700 : 0;
}

/**
 * The calls to write.
 *
 * Statuses, directions, and outcomes are spread deliberately rather than randomly, so
 * every branch the UI has — a live call, a web call with no numbers, a failed call
 * with an error, a recording that exists but is not stored yet — is present exactly
 * once and can be reviewed.
 */
function buildCalls() {
  const calls = [];
  const now = Date.now();
  const DAY = 86_400_000;

  /** Statuses in the proportions a real workspace sees. */
  const plan = [
    ...Array.from({ length: 22 }, () => "completed"),
    "completed",
    "completed",
    "completed",
    "no_answer",
    "no_answer",
    "no_answer",
    "busy",
    "busy",
    "rejected",
    "failed",
    "failed",
    "canceled",
    "disconnected",
    "disconnected",
    "in_progress",
    "in_progress",
    "queued",
    "ringing",
    "completed",
    "completed",
    "completed",
    "completed",
    "completed",
  ];

  const hangupForCompleted = [
    "caller_hangup",
    "agent_completed",
    "agent_completed",
    "transferred",
    "voicemail_detected",
    "max_duration",
    "silence_timeout",
  ];

  /*
    A larger history repeats the plan's proportions, minus the statuses that only make
    sense for a call placed in the last few minutes. A "ringing" call from three weeks
    ago would be a stuck call, which is a different thing to look at.
  */
  const settled = plan.filter((status) => !["in_progress", "queued", "ringing"].includes(status));
  const total = options.calls ?? plan.length;
  const statuses = Array.from({ length: total }, (_, index) =>
    index < plan.length ? plan[index] : pick(settled),
  );

  /** Fewer calls at the weekend, so a daily chart has a shape rather than a plateau. */
  function pickDaysAgo() {
    for (;;) {
      const daysAgo = between(0, options.days - 1);
      const weekday = new Date(now - daysAgo * DAY).getUTCDay();
      if (weekday !== 0 && weekday !== 6) return daysAgo;
      if (random() < 0.25) return daysAgo;
    }
  }

  statuses.forEach((status, index) => {
    const callId = id(`call-${index}`);
    const agent = AGENTS[index % AGENTS.length];

    // Spread across the history, with the first few in the last couple of hours so
    // "today" has data and the live calls are recent.
    const createdAt =
      index < 4
        ? new Date(now - between(5, 150) * 60_000)
        : new Date(now - pickDaysAgo() * DAY - between(0, 23) * 3_600_000);

    const answered = status === "completed" || status === "disconnected";
    const durationSec = answered ? between(20, 900) : status === "in_progress" ? between(15, 240) : 0;
    const ringDurationSec = status === "queued" ? null : between(2, 25);

    const direction = index === 7 || index === 19 ? "web" : index % 3 === 0 ? "inbound" : "outbound";

    let hangupReason = null;
    if (status === "completed") hangupReason = hangupForCompleted[index % hangupForCompleted.length];
    else if (status === "no_answer") hangupReason = "silence_timeout";
    else if (status === "busy" || status === "rejected") hangupReason = "caller_hangup";
    else if (status === "disconnected") hangupReason = "network_failure";
    else if (status === "canceled") hangupReason = "stopped_by_user";
    else if (status === "failed") hangupReason = index % 2 === 0 ? "provider_failure" : "unknown";

    // Recordings on most completed calls; only some of those have our stored copy. The
    // mix is the point — the detail page distinguishes "carrier has it" from "we have
    // it", and both states need to be visible.
    const hasRecording = answered && index % 5 !== 0;
    const stored = hasRecording && index % 2 === 0;

    const hasTranscript = answered && durationSec > 60;

    calls.push({
      id: callId,
      workspaceId: ACME_WORKSPACE,
      agentId: id(`agent-${agent.key}`),
      agentKey: agent.key,
      agentVersion: 1,
      batchId: index === 5 || index === 11 || index === 23 ? id("batch-1") : null,
      direction,
      status,
      hangupReason,
      errorMessage:
        status === "failed"
          ? hangupReason === "unknown"
            ? "The carrier rejected the call before it rang. Check that the number can receive calls."
            : "The speech provider rejected the request: the configured voice is not available on your plan."
          : null,
      fromNumber: direction === "web" ? null : direction === "inbound" ? pick(CALLER_NUMBERS) : pick(OUR_NUMBERS),
      toNumber: direction === "web" ? null : direction === "inbound" ? pick(OUR_NUMBERS) : pick(CALLER_NUMBERS),
      durationSec,
      ringDurationSec,
      recordingUrl: hasRecording ? `https://recordings.example.com/${callId}.mp3` : null,
      recordingStorageKey: stored ? `recordings/${ACME_WORKSPACE}/${callId}.mp3` : null,
      recordingBytes: stored ? durationSec * 16000 : null,
      providerHangupCode: answered ? pick(["NORMAL_CLEARING", "16", "USER_BUSY"]) : null,
      variables: index % 4 === 0 ? { customer_name: pick(["Priya Raman", "James Okafor", "Mei Lin"]) } : {},
      extractedData:
        status === "completed" && index % 6 === 0
          ? { order_id: "44921", resolved: true, sentiment: pick(["positive", "neutral"]) }
          : null,
      summary:
        status === "completed"
          ? pick([
              "Caller asked about a delayed order. Agent confirmed it shipped and sent a tracking link.",
              "Reminder acknowledged. Caller could not make the original slot and was rescheduled.",
              "Qualified as a 40-server migration with a two-month timeline. Decision maker is the CTO.",
              "Caller could not pay in full. A three-month plan was agreed and confirmed by email.",
            ])
          : null,
      answeredByVoicemail: hangupReason === "voicemail_detected",
      createdAt,
      startedAt: status === "queued" ? null : new Date(createdAt.getTime() + (ringDurationSec ?? 0) * 1000),
      endedAt:
        status === "in_progress" || status === "queued" || status === "ringing"
          ? null
          : new Date(createdAt.getTime() + ((ringDurationSec ?? 0) + durationSec) * 1000),
      hasTranscript,
    });
  });

  return calls;
}

/**
 * One call's turns, from its agent's script.
 *
 * `transcriptIndex` counts only the calls that actually get a transcript, which is
 * what the deliberate outliers below are keyed off. Keying them off the call's
 * position in the whole list was a bug: most calls have no transcript, so two of the
 * three pathological stages and the failed tool call never landed, and the badges
 * that exist to surface them had nothing to point at.
 */
function buildTurns(call, transcriptIndex) {
  const script = SCRIPTS[call.agentKey];
  const turns = [];
  let cursorMs = 0;
  const budgetMs = call.durationSec * 1000;
  // Leaves room so the last turn still ends inside the call's duration.
  const perTurn = Math.max(Math.floor(budgetMs / (script.length + 1)), 900);

  script.forEach(([role, payload], sequence) => {
    const startMs = cursorMs;
    const spokenMs = Math.min(perTurn - between(100, 400), budgetMs - startMs);
    const endMs = startMs + Math.max(spokenMs, 400);
    cursorMs = endMs + between(120, 500);

    const turn = {
      id: id(`turn-${call.id}-${sequence}`),
      callId: call.id,
      sequence,
      role,
      text: role === "tool" ? `${payload}(…)` : payload,
      startMs,
      endMs,
      interrupted: false,
      latencyTranscriberMs: null,
      latencyLlmMs: null,
      latencySynthesizerMs: null,
      latencyTotalMs: null,
      toolCalls: null,
      confidence: null,
      language: null,
    };

    if (role === "agent") {
      // The four stages. `total` is less than their sum, because the stages overlap:
      // synthesis starts while the model is still generating.
      let transcriber = between(90, 380);
      let llm = between(160, 880);
      let synthesizer = between(95, 480);

      /*
        Three deliberate outliers, one per stage, on the richest transcripts. Without
        them the "which stage was slow" annotation has nothing to point at, and a
        reviewer cannot tell a working bottleneck badge from one that never fires.
      */
      if (transcriptIndex === 0 && sequence === 3) llm = 2600;
      if (transcriptIndex === 1 && sequence === 5) synthesizer = 1900;
      if (transcriptIndex === 2 && sequence === 1) transcriber = 1500;

      const sum = transcriber + llm + synthesizer;
      const largest = Math.max(transcriber, llm, synthesizer);
      turn.latencyTranscriberMs = transcriber;
      turn.latencyLlmMs = llm;
      turn.latencySynthesizerMs = synthesizer;
      // Between the largest stage and the sum, which is what overlap means.
      turn.latencyTotalMs = Math.round(largest + (sum - largest) * 0.55);

      // A cut-off agent turn. The script's own text trails mid-sentence on these, so
      // the marker and the words agree.
      if (payload.endsWith("tracking") || payload.endsWith("someone")) {
        turn.interrupted = true;
      }
    }

    if (role === "user") {
      // Two deliberately low scores, so the low-confidence badge is reviewable. A low
      // score is the explanation for a reply that reads as a non-sequitur.
      turn.confidence =
        (transcriptIndex === 0 && sequence === 4) || (transcriptIndex === 3 && sequence === 2)
          ? 0.58
          : Number((0.72 + random() * 0.27).toFixed(2));
      if (transcriptIndex === 1 && sequence === 6) turn.language = "hi-IN";
    }

    if (role === "tool") {
      const spec = TOOL_RESULTS[payload];
      // One failed tool call, so the error path in the transcript renders somewhere.
      const failed = transcriptIndex === 1 && payload === "lookup_appointment";
      turn.toolCalls = [
        {
          toolName: payload,
          arguments: spec.arguments,
          // One failure, so the error path renders. A tool that failed has an error
          // instead of a result, never both.
          ...(failed
            ? { errorMessage: "The scheduling API timed out after 5000ms." }
            : { result: spec.result }),
          durationMs: spec.durationMs ?? between(180, 1100),
        },
      ];
    }

    turns.push(turn);
  });

  return turns;
}

async function main() {
  let connectionString = process.env.DATABASE_URL;
  if (connectionString === undefined || connectionString === "") {
    const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
    const match = env.match(/DATABASE_URL=(.*)/);
    if (match === null) throw new Error("DATABASE_URL is not set in .env");
    connectionString = match[1].trim().replace(/^["']|["']$/g, "");
  }

  const client = new pg.Client({ connectionString });
  await client.connect();

  const calls = buildCalls();
  const otherCalls = [
    {
      id: id("leak-call-0"),
      fromNumber: "+19995550000",
      toNumber: "+19995550001",
    },
    {
      id: id("leak-call-1"),
      fromNumber: "+19995550001",
      toNumber: "+19995550000",
    },
  ];

  const allCallIds = [...calls.map((c) => c.id), ...otherCalls.map((c) => c.id)];
  const agentIds = [...AGENTS.map((a) => id(`agent-${a.key}`)), id("agent-leak")];

  try {
    await client.query("begin");

    // Cleanup, in dependency order and scoped to this script's own ids. Turns cascade
    // from calls, but they are deleted explicitly so a partial previous run cannot
    // leave orphans behind.
    await client.query("delete from transcript_turn where call_id = any($1::uuid[])", [allCallIds]);
    await client.query("delete from call where id = any($1::uuid[])", [allCallIds]);
    await client.query("delete from daily_usage where workspace_id = any($1::uuid[])", [
      [ACME_WORKSPACE, OTHER_WORKSPACE],
    ]);
    await client.query("delete from agent_version where agent_id = any($1::uuid[])", [agentIds]);
    await client.query("delete from agent where id = any($1::uuid[])", [agentIds]);

    // --- agents --------------------------------------------------------------
    for (const agent of AGENTS) {
      const agentId = id(`agent-${agent.key}`);
      await client.query(
        `insert into agent (id, workspace_id, name, description, current_version, created_at, updated_at)
         values ($1, $2, $3, $4, 1, now() - interval '40 days', now() - interval '3 days')`,
        [agentId, ACME_WORKSPACE, agent.name, `Handles ${agent.name.toLowerCase()} calls.`],
      );
      await client.query(
        `insert into agent_version (id, agent_id, workspace_id, version, config, system_prompt, created_at)
         values ($1, $2, $3, 1, $4, $5, now() - interval '40 days')`,
        [
          id(`agent-version-${agent.key}`),
          agentId,
          ACME_WORKSPACE,
          JSON.stringify(AGENT_CONFIG),
          `You are a helpful voice agent handling ${agent.name.toLowerCase()}. Be brief and natural.`,
        ],
      );
    }

    const leakAgentId = id("agent-leak");
    await client.query(
      `insert into agent (id, workspace_id, name, current_version, created_at, updated_at)
       values ($1, $2, 'SHOULD-NOT-LEAK', 1, now(), now())`,
      [leakAgentId, OTHER_WORKSPACE],
    );
    await client.query(
      `insert into agent_version (id, agent_id, workspace_id, version, config, system_prompt, created_at)
       values ($1, $2, $3, 1, $4, 'Cross-tenant isolation fixture.', now())`,
      [id("agent-version-leak"), leakAgentId, OTHER_WORKSPACE, JSON.stringify(AGENT_CONFIG)],
    );

    // --- calls ---------------------------------------------------------------
    let transcriptCalls = 0;
    let turnTotal = 0;

    for (const call of calls) {
      // `transcriptCalls` rather than `index`: the outliers inside `buildTurns` are
      // keyed off which transcript this is, not which call.
      const turns =
        call.hasTranscript && transcriptCalls < 14 ? buildTurns(call, transcriptCalls) : [];
      if (turns.length > 0) transcriptCalls += 1;
      turnTotal += turns.length;

      const agentInterrupts = turns.filter((t) => t.interrupted).length;

      await client.query(
        `insert into call (
           id, workspace_id, agent_id, agent_version, batch_id, direction, status, hangup_reason,
           error_message, telephony_provider, provider_call_id, from_number, to_number,
           duration_sec, ring_duration_sec, recording_url, recording_storage_key, recording_bytes,
           provider_hangup_code,
           variables, extracted_data, summary, answered_by_voicemail,
           turn_count, user_interrupted_agent, agent_interrupted_user,
           median_response_ms, p95_response_ms, talk_to_listen_ratio,
           scheduled_at, started_at, ended_at, created_at, updated_at
         ) values (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
           $20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$33
         )`,
        [
          call.id,
          call.workspaceId,
          call.agentId,
          call.agentVersion,
          call.batchId,
          call.direction,
          call.status,
          call.hangupReason,
          call.errorMessage,
          "twilio",
          `CA${call.id.replace(/-/g, "").slice(0, 30)}`,
          call.fromNumber,
          call.toNumber,
          call.durationSec,
          call.ringDurationSec,
          call.recordingUrl,
          call.recordingStorageKey,
          call.recordingBytes,
          call.providerHangupCode,
          JSON.stringify(call.variables),
          call.extractedData === null ? null : JSON.stringify(call.extractedData),
          call.summary,
          call.answeredByVoicemail,
          turns.length,
          agentInterrupts,
          between(0, 2),
          // A bad week for response time, so a latency chart has something to show.
          call.durationSec === 0 ? null : between(300, 1400) + slowWeekPenalty(call.createdAt),
          call.durationSec === 0 ? null : between(1500, 3000) + slowWeekPenalty(call.createdAt) * 2,
          call.durationSec === 0 ? null : Number((0.6 + random() * 3.6).toFixed(2)),
          null,
          call.startedAt,
          call.endedAt,
          call.createdAt,
        ],
      );

      for (const turn of turns) {
        await client.query(
          `insert into transcript_turn (
             id, call_id, sequence, role, text, start_ms, end_ms, interrupted,
             latency_transcriber_ms, latency_llm_ms, latency_synthesizer_ms, latency_total_ms,
             tool_calls, confidence, language, created_at
           ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now())`,
          [
            turn.id,
            turn.callId,
            turn.sequence,
            turn.role,
            turn.text,
            turn.startMs,
            turn.endMs,
            turn.interrupted,
            turn.latencyTranscriberMs,
            turn.latencyLlmMs,
            turn.latencySynthesizerMs,
            turn.latencyTotalMs,
            turn.toolCalls === null ? null : JSON.stringify(turn.toolCalls),
            turn.confidence,
            turn.language,
          ],
        );
      }
    }

    // The cross-tenant fixture.
    for (const leak of otherCalls) {
      await client.query(
        `insert into call (
           id, workspace_id, agent_id, agent_version, direction, status, hangup_reason,
           telephony_provider, from_number, to_number, duration_sec,
           summary, turn_count, started_at, ended_at, created_at
         ) values ($1,$2,$3,1,'inbound','completed','caller_hangup','twilio',$4,$5,120,
           'SHOULD-NOT-LEAK: this call belongs to another workspace.',0,
           now() - interval '1 hour', now() - interval '50 minutes', now() - interval '1 hour')`,
        [leak.id, OTHER_WORKSPACE, leakAgentId, leak.fromNumber, leak.toNumber],
      );
    }

    /*
      --- daily_usage -------------------------------------------------------

      Aggregated from the calls just written rather than invented, because the
      analytics page reads this table and the call list reads `call`: numbers that
      disagree would look like a bug in whichever page the reviewer checked second.

      Per-agent rows only, never a null-agent total. `usage-rollup.ts` is explicit
      that a workspace total is derived with SUM, because a stored total has two
      sources of truth.
    */
    if (options.rollup) await client.query(
      `insert into daily_usage (id, workspace_id, day, agent_id, call_count, answered_count,
         total_duration_sec, created_at, updated_at)
       select
         gen_random_uuid(),
         c.workspace_id,
         date_trunc('day', c.created_at at time zone 'UTC'),
         c.agent_id,
         count(*),
         count(*) filter (where c.status = 'completed'),
         coalesce(sum(c.duration_sec), 0),
         now(), now()
       from call c
       where c.workspace_id = any($1::uuid[])
       group by c.workspace_id, date_trunc('day', c.created_at at time zone 'UTC'), c.agent_id`,
      [[ACME_WORKSPACE, OTHER_WORKSPACE]],
    );

    await client.query("commit");

    // --- verification ------------------------------------------------------
    const counts = await client.query(
      `select
         (select count(*) from call where workspace_id = $1) as acme_calls,
         (select count(*) from call where workspace_id = $2) as other_calls,
         (select count(*) from transcript_turn t join call c on c.id = t.call_id
            where c.workspace_id = $1) as turns,
         (select count(*) from daily_usage where workspace_id = $1) as usage_rows,
         (select count(*) from daily_usage where workspace_id = $1 and agent_id is null) as null_agent_rows`,
      [ACME_WORKSPACE, OTHER_WORKSPACE],
    );
    const row = counts.rows[0];

    // A sequence gap would break the transcript's ordering silently, so it is checked
    // rather than assumed.
    const gaps = await client.query(
      `select t.call_id, count(*) as n, max(t.sequence) as max_seq
       from transcript_turn t join call c on c.id = t.call_id
       where c.workspace_id = $1
       group by t.call_id
       having count(*) <> max(t.sequence) + 1`,
      [ACME_WORKSPACE],
    );

    const agreement = await client.query(
      `select
         (select coalesce(sum(call_count), 0) from daily_usage
            where workspace_id = $1 and agent_id is not null) as rollup_calls,
         (select count(*) from call where workspace_id = $1) as real_calls`,
      [ACME_WORKSPACE],
    );

    const richest = await client.query(
      `select t.call_id, count(*) as turns
       from transcript_turn t join call c on c.id = t.call_id
       where c.workspace_id = $1
       group by t.call_id order by count(*) desc limit 4`,
      [ACME_WORKSPACE],
    );

    const withRecording = await client.query(
      `select id from call where workspace_id = $1 and recording_storage_key is not null limit 1`,
      [ACME_WORKSPACE],
    );

    const byStatus = await client.query(
      `select status, count(*)::int as n from call where workspace_id = $1 group by status order by 2 desc`,
      [ACME_WORKSPACE],
    );

    console.log("seeded");
    console.log(`  Acme calls          ${row.acme_calls}`);
    console.log(`  other-workspace     ${row.other_calls} (cross-tenant fixture)`);
    console.log(`  transcript turns    ${row.turns} across ${transcriptCalls} calls`);
    console.log(`  daily_usage rows    ${row.usage_rows} (null-agent rows: ${row.null_agent_rows})`);
    console.log(`  sequence gaps       ${gaps.rowCount === 0 ? "none" : `${gaps.rowCount} FAILED`}`);
    console.log(
      `  rollup agreement    ${agreement.rows[0].rollup_calls} rolled up vs ${agreement.rows[0].real_calls} calls`,
    );
    console.log(`  by status           ${byStatus.rows.map((r) => `${r.status}=${r.n}`).join(" ")}`);
    console.log("  richest transcripts:");
    for (const r of richest.rows) {
      console.log(`    /calls/${r.call_id}  (${r.turns} turns)`);
    }
    if (withRecording.rows[0] !== undefined) {
      console.log(`  stored recording:   /calls/${withRecording.rows[0].id}`);
    }
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
}

await main();
