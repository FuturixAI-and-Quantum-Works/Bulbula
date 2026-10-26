import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { appError, campaignBriefSchema, defaultAgentConfig, ok } from "@voxai/core";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import type { LlmAdapter, LlmEvent, LlmMessage } from "@voxai/providers";
import { eq } from "drizzle-orm";
import { createLogger } from "../observability/logger";
import type { DeliveredJob } from "../queue/types";
import { analyseTranscript, buildAnalysisMessages, createCallAnalyzeHandler } from "./call-analyze";

/**
 * The analysis's prompt and its handling of a model's answer, with a scripted model.
 *
 * The database half of the handler is plain reads and one conditional update; what can go
 * wrong is what the model is told and what is kept of its answer, which is tested here.
 */

const brief = campaignBriefSchema.parse({
  goal: "Remind {name} of the overdue EMI and agree a date to pay.",
  fields: [
    { key: "promised_to_pay", label: "Promised to pay", type: "yes_no", required: true },
    { key: "payment_date", label: "Payment date", type: "date" },
    { key: "payment_mode", label: "Payment mode", type: "choice", options: ["UPI", "Card"] },
  ],
  outcomes: [
    { key: "promised", label: "Promised to pay", isSuccess: true },
    { key: "wrong_person", label: "Wrong person", description: "Someone else answered." },
  ],
});

const transcript = [
  { role: "agent", text: "Namaste Ravi ji, aapki EMI baaki hai." },
  { role: "user", text: "Haan, main Friday ko UPI se de dunga." },
];

/** A model that answers every request with `events`, and records what it was sent. */
function scripted(events: readonly LlmEvent[]) {
  const requests: (readonly LlmMessage[])[] = [];
  const adapter: LlmAdapter = {
    providerId: "openai",
    generate: (request) => {
      requests.push(request.messages);
      return (async function* () {
        yield* events;
      })();
    },
  };
  return { adapter, requests };
}

const callDate = new Date("2026-10-26T10:00:00Z");

/** The real handler, with a scripted model and a connected key. */
function handlerWith(adapter: LlmAdapter) {
  return createCallAnalyzeHandler({
    logger: createLogger("error"),
    llmFor: () => adapter,
    credentialFor: async () => ok({ apiKey: "test" }),
    now: () => new Date("2026-10-26T10:05:00Z"),
  });
}

/** A delivery of one call's analysis, on the given attempt of four. */
function job(payload: { workspaceId: string; callId: string }, attempt = 1): DeliveredJob {
  return { id: randomUUID(), job: { kind: "call.analyze", payload }, attempt, maxAttempts: 4 };
}

describe("buildAnalysisMessages", () => {
  it("states the fields, outcomes, formats and the call's date", () => {
    const [system, user] = buildAnalysisMessages({
      brief,
      transcript,
      variables: { name: "Ravi", amount_due: "4500" },
      callDate,
    });

    assert.equal(system?.role, "system");
    const instructions = system?.role === "system" ? system.content : "";
    assert.match(instructions, /"promised_to_pay": Promised to pay \(true or false\)/);
    assert.match(instructions, /"payment_mode": Payment mode \(one of "UPI", "Card"\)/);
    assert.match(instructions, /"wrong_person": Wrong person\. Someone else answered\./);
    assert.match(instructions, /The call took place on 2026-10-26/);

    const content = user?.role === "user" ? user.content : "";
    assert.match(content, /- name: Ravi/);
    assert.match(content, /Person: Haan, main Friday ko UPI se de dunga\./);
    assert.match(content, /Agent: Namaste Ravi ji/);
  });
});

describe("analyseTranscript", () => {
  it("stores what the model found, checked against the brief", async () => {
    const { adapter } = scripted([
      {
        type: "text_delta",
        text: '{"data": {"promised_to_pay": true, "payment_date": "2026-10-30", ',
      },
      { type: "text_delta", text: '"payment_mode": "upi"}, "outcome": "promised", ' },
      { type: "text_delta", text: '"summary": "Ravi will pay by UPI on Friday."}' },
      { type: "done", reason: "stop" },
    ]);

    const result = await analyseTranscript({
      adapter,
      llm: defaultAgentConfig.llm,
      credentials: { apiKey: "test" },
      brief,
      transcript,
      variables: {},
      callDate,
    });

    assert.ok(result.ok);
    assert.deepEqual(result.value, {
      data: { promised_to_pay: true, payment_date: "2026-10-30", payment_mode: "UPI" },
      outcome: "promised",
      summary: "Ravi will pay by UPI on Friday.",
    });
  });

  it("reports a model failure so the job can retry it", async () => {
    const { adapter } = scripted([
      {
        type: "error",
        error: appError("provider_error", "sarvam returned 503", { retryable: true }),
      },
    ]);

    const result = await analyseTranscript({
      adapter,
      llm: defaultAgentConfig.llm,
      credentials: {},
      brief,
      transcript,
      variables: {},
      callDate,
    });

    assert.equal(result.ok, false);
    assert.equal(result.ok ? null : result.error.retryable, true);
  });

  it("reports an answer with no JSON in it as a retryable failure", async () => {
    const { adapter } = scripted([
      { type: "text_delta", text: "I could not read the call." },
      { type: "done", reason: "stop" },
    ]);

    const result = await analyseTranscript({
      adapter,
      llm: defaultAgentConfig.llm,
      credentials: {},
      brief,
      transcript,
      variables: {},
      callDate,
    });

    assert.equal(result.ok, false);
  });
});

describe(
  "the call.analyze handler",
  { skip: process.env.TEST_DATABASE_URL === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;

    before(async () => {
      const prepared = await prepareTestDatabase("worker_analysis");
      assert.ok(prepared);
      db = prepared;
    });

    after(async () => {
      await closeDb();
    });

    /** A workspace with an agent, a campaign carrying `brief`, and one ended call in it. */
    async function seed(params: { readonly userSpoke: boolean }) {
      const organizationId = randomUUID();
      const slug = `analysis-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Analysis", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Analysis", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      const [agent] = await db
        .insert(schema.agent)
        .values({ workspaceId: workspace.id, name: "Reminders", currentVersion: 1 })
        .returning({ id: schema.agent.id });
      assert.ok(agent);
      await db.insert(schema.agentVersion).values({
        agentId: agent.id,
        workspaceId: workspace.id,
        version: 1,
        config: defaultAgentConfig,
      });
      const [campaign] = await db
        .insert(schema.campaign)
        .values({
          workspaceId: workspace.id,
          agentId: agent.id,
          name: "EMI reminders",
          goal: brief.goal,
          collectFields: brief.fields,
          outcomes: brief.outcomes,
        })
        .returning({ id: schema.campaign.id });
      assert.ok(campaign);
      const [call] = await db
        .insert(schema.call)
        .values({
          workspaceId: workspace.id,
          agentId: agent.id,
          agentVersion: 1,
          batchId: campaign.id,
          direction: "outbound",
          status: "completed",
          telephonyProvider: "vobiz",
          endedAt: callDate,
        })
        .returning({ id: schema.call.id });
      assert.ok(call);
      const turns = params.userSpoke ? transcript : transcript.slice(0, 1);
      await db.insert(schema.transcriptTurn).values(
        turns.map((turn, sequence) => ({
          callId: call.id,
          sequence,
          role: turn.role,
          text: turn.text,
          startMs: sequence * 1_000,
          endMs: sequence * 1_000 + 500,
        })),
      );
      return { workspaceId: workspace.id, callId: call.id };
    }

    async function stored(callId: string) {
      const [row] = await db
        .select({
          data: schema.call.extractedData,
          outcome: schema.call.outcome,
          summary: schema.call.summary,
          analyzedAt: schema.call.analyzedAt,
        })
        .from(schema.call)
        .where(eq(schema.call.id, callId));
      assert.ok(row);
      return row;
    }

    it("stores the collected data, outcome and summary, once", async () => {
      const call = await seed({ userSpoke: true });
      const { adapter, requests } = scripted([
        {
          type: "text_delta",
          text: '{"data": {"promised_to_pay": "yes", "payment_date": "2026-10-30", "payment_mode": "UPI"}, "outcome": "promised", "summary": "Will pay Friday."}',
        },
        { type: "done", reason: "stop" },
      ]);
      const handler = handlerWith(adapter);

      assert.deepEqual(await handler(job(call)), { status: "completed" });
      const row = await stored(call.callId);
      assert.deepEqual(row.data, {
        promised_to_pay: true,
        payment_date: "2026-10-30",
        payment_mode: "UPI",
      });
      assert.equal(row.outcome, "promised");
      assert.equal(row.summary, "Will pay Friday.");
      assert.notEqual(row.analyzedAt, null);

      // A duplicate delivery does nothing, and asks the model nothing.
      assert.equal((await handler(job(call))).status, "skipped");
      assert.equal(requests.length, 1);
    });

    it("marks a call nobody spoke on as done, without asking the model", async () => {
      const call = await seed({ userSpoke: false });
      const { adapter, requests } = scripted([]);

      assert.equal((await handlerWith(adapter)(job(call))).status, "skipped");
      assert.equal(requests.length, 0);
      const row = await stored(call.callId);
      assert.notEqual(row.analyzedAt, null);
      assert.equal(row.data, null);
    });

    it("retries a failed reading, and on the last attempt gives up and marks the call", async () => {
      const call = await seed({ userSpoke: true });
      const { adapter } = scripted([{ type: "text_delta", text: "no json here" }]);
      const handler = handlerWith(adapter);

      assert.equal((await handler(job(call, 1))).status, "retry");
      assert.equal((await stored(call.callId)).analyzedAt, null);

      assert.equal((await handler(job(call, 4))).status, "dead_letter");
      assert.notEqual((await stored(call.callId)).analyzedAt, null);
    });
  },
);
