/**
 * Exercises the engine's store layer against a real database.
 *
 * The unit tests cover every pure decision — barge-in, endpointing, latency, tool templating
 * — with no database involved, which leaves the queries untested. Those are exactly the code
 * that typechecks perfectly and is wrong: a `where` clause missing its workspace filter, an
 * upsert targeting the wrong constraint, a status transition that overwrites a terminal state.
 *
 * Four things are checked here, chosen because each one is invisible to the compiler:
 *
 * 1. **Turns are written as they finalise, and the write is idempotent.** A retried insert
 *    must not fail the unique index on (call, sequence).
 * 2. **A terminal status is never overwritten.** Carriers send `completed` after `no-answer`
 *    on the same call, and letting the later one win turns every unanswered call into a
 *    successful one in the dashboard.
 * 3. **Inbound routing resolves a number to its agent**, and a released number does not.
 * 4. **The final record round-trips**, including the denormalised quality metrics.
 *
 * Refuses to run against anything but a local database, and cleans up after itself.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

// The app loads .env through its own process; a standalone script has to do it itself. Same
// approach as `packages/db/scripts/smoke-credentials.mjs`.
for (const line of readFileSync(new URL("../../../.env", import.meta.url), "utf8").split("\n")) {
  const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (match?.[1] !== undefined && match[2] !== undefined && process.env[match[1]] === undefined) {
    process.env[match[1]] = match[2];
  }
}

const url = process.env.DATABASE_URL ?? "";
if (!url.includes("localhost") && !url.includes("127.0.0.1")) {
  console.error("Refusing to run: DATABASE_URL is not local.");
  process.exit(1);
}

const { getDb, closeDb, schema } = await import("@voxai/db");
const { eq } = await import("drizzle-orm");
const store = await import("../src/store/call.ts");
const agentStore = await import("../src/store/agent.ts");

const db = getDb();
let failures = 0;

function check(label, condition) {
  console.log(`${condition ? "ok  " : "FAIL"}  ${label}`);
  if (!condition) failures += 1;
}

const slug = `engine-smoke-${randomUUID().slice(0, 8)}`;
const dialled = `+1555${Math.floor(Math.random() * 9_000_000 + 1_000_000)}`;

const [org] = await db
  .insert(schema.organization)
  .values({ id: randomUUID(), name: "Engine Smoke", slug, createdAt: new Date() })
  .returning({ id: schema.organization.id });

const [workspace] = await db
  .insert(schema.workspace)
  .values({ organizationId: org.id, name: "Engine Smoke", slug })
  .returning({ id: schema.workspace.id });

try {
  // --- an agent with a pinned version ---------------------------------------
  const [agent] = await db
    .insert(schema.agent)
    .values({ workspaceId: workspace.id, name: `smoke-${slug}`, currentVersion: 1 })
    .returning({ id: schema.agent.id });

  const config = {
    transcriber: {
      provider: "deepgram",
      model: "nova-3",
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
      voiceId: "voice-1",
      stream: true,
      bufferSize: 220,
      speed: 1,
      caching: true,
    },
    conversation: {
      welcomeMessage: "Hello {firstName}.",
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

  await db.insert(schema.agentVersion).values({
    agentId: agent.id,
    workspaceId: workspace.id,
    version: 1,
    config,
    systemPrompt: "You are a support agent.",
  });

  const loaded = await agentStore.loadPinnedVersion({
    workspaceId: workspace.id,
    agentId: agent.id,
    version: 1,
  });
  check("loadPinnedVersion returns the pinned snapshot", loaded.ok);
  check(
    "the jsonb config is parsed into a usable AgentConfig",
    loaded.ok && loaded.value.config.transcriber.endpointingMs === 200,
  );
  check(
    "the system prompt comes back",
    loaded.ok && loaded.value.systemPrompt === "You are a support agent.",
  );

  // The whole point of pinning: a version that does not exist must not silently fall back to
  // the current one, or an edit mid-call would change the conversation.
  const missingVersion = await agentStore.loadPinnedVersion({
    workspaceId: workspace.id,
    agentId: agent.id,
    version: 99,
  });
  check("a missing version is not_found rather than a fallback", !missingVersion.ok);

  // Cross-workspace read, the one that matters.
  const otherWorkspace = randomUUID();
  const crossTenant = await agentStore.loadPinnedVersion({
    workspaceId: otherWorkspace,
    agentId: agent.id,
    version: 1,
  });
  check("another workspace cannot load this agent's version", !crossTenant.ok);

  // --- inbound routing -----------------------------------------------------
  // A removed row for the same number, inserted first so an unfiltered lookup finds it.
  await db.insert(schema.phoneNumber).values({
    workspaceId: workspace.id,
    e164: dialled,
    provider: "twilio",
    releasedAt: new Date(),
  });

  const [number] = await db
    .insert(schema.phoneNumber)
    .values({
      workspaceId: workspace.id,
      e164: dialled,
      provider: "twilio",
      country: "US",
      inboundAgentId: agent.id,
    })
    .returning({ id: schema.phoneNumber.id });

  const routed = await store.findInboundAgent(dialled);
  check(
    "a dialled number resolves to its active row's workspace and agent",
    routed.ok && routed.value.agentId === agent.id && routed.value.workspaceId === workspace.id,
  );

  const unknownNumber = await store.findInboundAgent("+15550000000");
  check("an unknown number does not route", !unknownNumber.ok);

  // --- an inbound call ----------------------------------------------------
  const providerCallId = `CA${randomUUID().replace(/-/g, "")}`;
  const created = await store.createInboundCall({
    workspaceId: workspace.id,
    agentId: agent.id,
    agentVersion: 1,
    telephonyProvider: "twilio",
    providerCallId,
    fromNumber: "+15551230000",
    toNumber: dialled,
  });
  check("createInboundCall inserts a row", created.ok);
  const callId = created.ok ? created.value.callId : null;

  const call = await store.loadCall(callId);
  check("loadCall returns the call", call.ok);
  check("an inbound call starts in_progress", call.ok && call.value.status === "in_progress");
  check("the call pins its agent version", call.ok && call.value.agentVersion === 1);

  // --- transcript turns, written as they finalise -------------------------
  await store.appendTurn({
    callId,
    sequence: 0,
    role: "user",
    text: "what are your hours?",
    startMs: 1_000,
    endMs: 1_800,
    interrupted: false,
    confidence: 0.94,
  });

  await store.appendTurn({
    callId,
    sequence: 1,
    role: "agent",
    text: "We're open nine to five.",
    startMs: 2_000,
    endMs: 3_400,
    interrupted: true,
    // All four stages, so the record is persisted rather than dropped.
    latency: { transcriberMs: 260, llmMs: 240, synthesizerMs: 180, totalMs: 695 },
    toolCalls: [
      {
        toolName: "lookup_hours",
        arguments: { day: "monday" },
        result: { open: "09:00" },
        durationMs: 412,
      },
    ],
  });

  const turns = await db
    .select()
    .from(schema.transcriptTurn)
    .where(eq(schema.transcriptTurn.callId, callId));

  check("both turns were written", turns.length === 2);
  const agentTurn = turns.find((turn) => turn.role === "agent");
  check("the interrupted flag persists", agentTurn?.interrupted === true);
  check(
    "latency is stored per stage",
    agentTurn?.latencyTranscriberMs === 260 && agentTurn?.latencyLlmMs === 240,
  );
  check(
    "totalMs is stored as measured, not as the sum of the stages",
    agentTurn?.latencyTotalMs === 695 && agentTurn?.latencyTotalMs !== 260 + 240 + 180,
  );
  check("tool invocations round-trip through jsonb", agentTurn?.toolCalls?.[0]?.durationMs === 412);
  const userTurn = turns.find((turn) => turn.role === "user");
  check(
    "transcriber confidence persists on a user turn",
    Math.abs((userTurn?.confidence ?? 0) - 0.94) < 0.001,
  );

  // A retried write must not fail the unique index. This is what makes the write path safe to
  // call again after an acknowledgement is lost.
  await store.appendTurn({
    callId,
    sequence: 0,
    role: "user",
    text: "a duplicate that must not be inserted",
    startMs: 1_000,
    endMs: 1_800,
    interrupted: false,
  });
  const afterRetry = await db
    .select({ id: schema.transcriptTurn.id })
    .from(schema.transcriptTurn)
    .where(eq(schema.transcriptTurn.callId, callId));
  check("a retried turn write is idempotent", afterRetry.length === 2);

  // A turn with an incomplete latency record is persisted without latency rather than rejected:
  // the text is what matters most.
  await store.appendTurn({
    callId,
    sequence: 2,
    role: "agent",
    text: "cut off before the first token",
    startMs: 4_000,
    endMs: 4_100,
    interrupted: true,
    latency: { transcriberMs: 260 },
  });
  const partial = await db
    .select()
    .from(schema.transcriptTurn)
    .where(eq(schema.transcriptTurn.callId, callId));
  const cutOff = partial.find((turn) => turn.sequence === 2);
  check("a turn with partial latency still persists its text", cutOff !== undefined);
  check("an incomplete latency record is stored as null", cutOff?.latencyTotalMs === null);

  // --- status transitions -------------------------------------------------
  // A webhook verified by another workspace must not touch this call.
  const otherTenant = await store.applyProviderStatus({
    workspaceId: otherWorkspace,
    providerCallId,
    telephonyProvider: "twilio",
    providerStatus: "completed",
  });
  check("a webhook verified by another workspace does not match", !otherTenant.ok);

  const answered = await store.applyProviderStatus({
    workspaceId: workspace.id,
    providerCallId,
    telephonyProvider: "twilio",
    providerStatus: "no-answer",
  });
  check("a carrier status maps onto our own", answered.ok && answered.value.status === "no_answer");

  // The one that matters: carriers send `completed` after `no-answer` on the same call, and
  // letting it win would turn every unanswered call into a successful one.
  const later = await store.applyProviderStatus({
    workspaceId: workspace.id,
    providerCallId,
    telephonyProvider: "twilio",
    providerStatus: "completed",
    durationSec: 42,
  });
  check("a terminal status is not overwritten", later.ok && later.value.status === "no_answer");

  const afterTerminal = await db
    .select({ status: schema.call.status, durationSec: schema.call.durationSec })
    .from(schema.call)
    .where(eq(schema.call.id, callId));
  check("the status stayed terminal", afterTerminal[0]?.status === "no_answer");
  check("the duration from the final webhook is still taken", afterTerminal[0]?.durationSec === 42);

  // A webhook naming another provider must not match this call, even with the same id string.
  const wrongProvider = await store.applyProviderStatus({
    workspaceId: workspace.id,
    providerCallId,
    telephonyProvider: "plivo",
    providerStatus: "completed",
  });
  check("a webhook from a different provider does not match", !wrongProvider.ok);

  // --- the final record ---------------------------------------------------
  await store.finaliseCall({
    callId,
    workspaceId: workspace.id,
    status: "completed",
    hangupReason: "caller_hangup",
    durationSec: 42,
    turnCount: 3,
    userInterruptedAgent: 1,
    agentInterruptedUser: 0,
    medianResponseMs: 695,
    p95ResponseMs: 1_200,
    talkToListenRatio: 1.75,
    answeredByVoicemail: false,
  });

  const finalised = await db.select().from(schema.call).where(eq(schema.call.id, callId));
  const record = finalised[0];

  check("the final status is written", record?.status === "completed");
  check("the hangup reason is written", record?.hangupReason === "caller_hangup");
  check("the duration is written", record?.durationSec === 42);
  check("conversation metrics are denormalised onto the call", record?.userInterruptedAgent === 1);
  check("endedAt is set", record?.endedAt !== null);

  // --- outbound idempotency ----------------------------------------------
  const key = `smoke-${randomUUID()}`;
  const first = await store.createOutboundCall({
    workspaceId: workspace.id,
    agentId: agent.id,
    agentVersion: 1,
    telephonyProvider: "twilio",
    fromNumber: dialled,
    toNumber: "+15559990000",
    variables: { firstName: "Priya" },
    idempotencyKey: key,
  });
  const second = await store.createOutboundCall({
    workspaceId: workspace.id,
    agentId: agent.id,
    agentVersion: 1,
    telephonyProvider: "twilio",
    fromNumber: dialled,
    toNumber: "+15559990000",
    variables: { firstName: "Priya" },
    idempotencyKey: key,
  });

  check("an outbound call starts queued", first.ok && !first.value.reused);
  check(
    "a retried request with the same key returns the original call",
    second.ok && second.value.reused && second.value.callId === first.value.callId,
  );

  const outbound = await store.loadCall(first.ok ? first.value.callId : null);
  check("call variables round-trip", outbound.ok && outbound.value.variables.firstName === "Priya");

  // Two keyless calls must both insert: the unique index is partial on `is not null`, and a
  // NULL colliding would make the second call impossible.
  for (const _ of [0, 1]) {
    // eslint-disable-next-line no-await-in-loop -- the second insert must see the first
    const keyless = await store.createOutboundCall({
      workspaceId: workspace.id,
      agentId: agent.id,
      agentVersion: 1,
      telephonyProvider: "twilio",
      fromNumber: dialled,
      toNumber: "+15558880000",
      variables: {},
    });
    check("a call with no idempotency key inserts", keyless.ok);
  }

  // --- browser test calls --------------------------------------------------
  const webCall = (staleBefore) =>
    store.createWebCall({
      workspaceId: workspace.id,
      agentId: agent.id,
      agentVersion: 1,
      limit: 2,
      staleBefore,
    });
  const longAgo = new Date(Date.now() - 60_000);

  const firstWeb = await webCall(longAgo);
  const secondWeb = await webCall(longAgo);
  const thirdWeb = await webCall(longAgo);
  check("two web calls fit under a limit of two", firstWeb.ok && secondWeb.ok);
  check("a third is rate limited", !thirdWeb.ok && thirdWeb.error.code === "rate_limited");

  const firstWebRow = await store.loadCall(firstWeb.ok ? firstWeb.value.callId : null);
  check(
    "a web call is queued with no numbers",
    firstWebRow.ok &&
      firstWebRow.value.status === "queued" &&
      firstWebRow.value.direction === "web" &&
      firstWebRow.value.telephonyProvider === "web" &&
      firstWebRow.value.fromNumber === null,
  );

  await store.markCallStarted({ callId: firstWeb.value.callId, workspaceId: workspace.id });
  const startedWeb = await store.loadCall(firstWeb.value.callId);
  check(
    "markCallStarted moves a queued call to in_progress",
    startedWeb.ok &&
      startedWeb.value.status === "in_progress" &&
      startedWeb.value.startedAt !== null,
  );

  // Every queued web call counts as abandoned once `staleBefore` is in the future. The second
  // call is cancelled, the started one keeps its slot, and so one slot frees up.
  const afterStale = await webCall(new Date(Date.now() + 60_000));
  check("a stale queued web call frees its slot", afterStale.ok);
  const abandoned = await store.loadCall(secondWeb.value.callId);
  check(
    "the abandoned web call is cancelled",
    abandoned.ok && abandoned.value.status === "canceled",
  );

  await store.markCallStarted({ callId: secondWeb.value.callId, workspaceId: workspace.id });
  const stillCancelled = await store.loadCall(secondWeb.value.callId);
  check(
    "markCallStarted never revives a cancelled call",
    stillCancelled.ok && stillCancelled.value.status === "canceled",
  );

  // A released number must stop routing, or a customer who gave up a number keeps answering
  // calls to it.
  await db
    .update(schema.phoneNumber)
    .set({ releasedAt: new Date() })
    .where(eq(schema.phoneNumber.id, number.id));
  const released = await store.findInboundAgent(dialled);
  check("a released number no longer routes", !released.ok);
} finally {
  // Cascades the workspace, its agent versions, calls, and transcript turns. The call rows
  // reference the agent with `onDelete: restrict`, so calls go first.
  await db.delete(schema.call).where(eq(schema.call.workspaceId, workspace.id));
  await db.delete(schema.organization).where(eq(schema.organization.id, org.id));
  await closeDb();
}

console.log(failures === 0 ? "\nsmoke:store ok" : `\n${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
