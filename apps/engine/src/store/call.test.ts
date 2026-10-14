import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { defaultAgentConfig, type AgentConfig, type CallStatus } from "@voxai/core";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { eq, inArray } from "drizzle-orm";
import { loadPinnedVersion } from "./agent.js";
import {
  appendTurn,
  applyProviderStatus,
  attachProviderCallId,
  createInboundCall,
  createOutboundCall,
  createWebCall,
  failCall,
  finaliseCall,
  findInboundAgent,
  loadCall,
  recordMediaConnected,
} from "./call.js";

/**
 * The call record against a real database.
 *
 * The queries are the code that typechecks perfectly and is still wrong: a `where` missing
 * its workspace filter, an upsert on the wrong constraint, a status write that overwrites a
 * terminal state. The transition rules themselves are tested without a database in
 * `call-transitions.test.ts`; this checks that the store applies them, including under
 * concurrency.
 *
 * Runs in the engine's own database (see `prepareTestDatabase`). Every test makes its own
 * calls, and the tests that count calls per workspace make their own workspace, so order
 * does not matter. Skipped locally when `TEST_DATABASE_URL` is unset; CI fails rather than
 * skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

const config: AgentConfig = {
  ...defaultAgentConfig,
  transcriber: { ...defaultAgentConfig.transcriber, endpointingMs: 200 },
  synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1" },
};

/** A number nobody else in the test database holds. */
const randomNumber = () => `+1555${Math.floor(Math.random() * 9_000_000 + 1_000_000)}`;

describe(
  "call record",
  { skip: testDatabaseUrl === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;
    const organizationIds: string[] = [];
    const workspaceIds: string[] = [];
    let workspaceId: string;
    let agentId: string;

    /** A workspace with one agent whose version 1 is saved. */
    async function createTenant(): Promise<{ workspaceId: string; agentId: string }> {
      const organizationId = randomUUID();
      const slug = `engine-store-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Engine Store", slug, createdAt: new Date() });
      organizationIds.push(organizationId);

      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Engine Store", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      workspaceIds.push(workspace.id);

      const [agent] = await db
        .insert(schema.agent)
        .values({ workspaceId: workspace.id, name: `agent-${slug}`, currentVersion: 1 })
        .returning({ id: schema.agent.id });
      assert.ok(agent);

      await db.insert(schema.agentVersion).values({
        agentId: agent.id,
        workspaceId: workspace.id,
        version: 1,
        config,
        systemPrompt: "You are a support agent.",
      });
      return { workspaceId: workspace.id, agentId: agent.id };
    }

    async function readCall(callId: string) {
      const [row] = await db.select().from(schema.call).where(eq(schema.call.id, callId));
      assert.ok(row, "the call row exists");
      return row;
    }

    async function inboundCall(providerCallId = `CA${randomUUID().replace(/-/g, "")}`) {
      const created = await createInboundCall({
        workspaceId,
        agentId,
        agentVersion: 1,
        telephonyProvider: "twilio",
        providerCallId,
        fromNumber: "+15551230000",
        toNumber: randomNumber(),
      });
      assert.ok(created.ok);
      return { callId: created.value.callId, providerCallId };
    }

    /** An outbound call the carrier has accepted under a fresh provider call id. */
    async function dialledCall() {
      const created = await createOutboundCall({
        workspaceId,
        agentId,
        agentVersion: 1,
        telephonyProvider: "twilio",
        fromNumber: randomNumber(),
        toNumber: "+15559990000",
        variables: {},
      });
      assert.ok(created.ok);
      const providerCallId = `CA${randomUUID().replace(/-/g, "")}`;
      await attachProviderCallId({ callId: created.value.callId, workspaceId, providerCallId });
      return { callId: created.value.callId, providerCallId };
    }

    /** A Twilio status webhook for this workspace's call. */
    function carrierReports(
      providerCallId: string,
      status: CallStatus | null,
      durationSec?: number,
    ) {
      const params = { workspaceId, providerCallId, telephonyProvider: "twilio", status };
      return applyProviderStatus(durationSec === undefined ? params : { ...params, durationSec });
    }

    const sessionOutcome = {
      hangupReason: "caller_hangup",
      durationSec: 42,
      turnCount: 3,
      userInterruptedAgent: 1,
      agentInterruptedUser: 0,
      medianResponseMs: 695,
      p95ResponseMs: 1_200,
      talkToListenRatio: 1.75,
      answeredByVoicemail: false,
    } as const;

    before(async () => {
      const prepared = await prepareTestDatabase("engine");
      assert.ok(prepared);
      db = prepared;
      ({ workspaceId, agentId } = await createTenant());
    });

    after(async () => {
      // The call rows reference the agent with `onDelete: restrict`, so calls go first;
      // deleting the organization then cascades its workspaces, agents and versions.
      if (workspaceIds.length > 0) {
        await db.delete(schema.call).where(inArray(schema.call.workspaceId, workspaceIds));
      }
      if (organizationIds.length > 0) {
        await db
          .delete(schema.organization)
          .where(inArray(schema.organization.id, organizationIds));
      }
      await closeDb();
    });

    // ------------------------------------------------------------ agent versions

    it("loads the pinned version with its config parsed", async () => {
      const loaded = await loadPinnedVersion({ workspaceId, agentId, version: 1 });
      assert.ok(loaded.ok);
      assert.equal(loaded.value.config.transcriber.endpointingMs, 200);
      assert.equal(loaded.value.systemPrompt, "You are a support agent.");
    });

    it("refuses a missing version rather than falling back to the current one", async () => {
      const missing = await loadPinnedVersion({ workspaceId, agentId, version: 99 });
      assert.ok(!missing.ok);
      assert.equal(missing.error.code, "not_found");
    });

    it("refuses another workspace's read of this agent's version", async () => {
      const crossTenant = await loadPinnedVersion({
        workspaceId: randomUUID(),
        agentId,
        version: 1,
      });
      assert.ok(!crossTenant.ok);
    });

    // ------------------------------------------------------------ inbound routing

    it("routes a dialled number to its active row, and stops once it is released", async () => {
      const dialled = randomNumber();
      // A released row for the same number, inserted first so an unfiltered lookup finds it.
      await db
        .insert(schema.phoneNumber)
        .values({ workspaceId, e164: dialled, provider: "twilio", releasedAt: new Date() });
      const [number] = await db
        .insert(schema.phoneNumber)
        .values({ workspaceId, e164: dialled, provider: "twilio", inboundAgentId: agentId })
        .returning({ id: schema.phoneNumber.id });
      assert.ok(number);

      const routed = await findInboundAgent(dialled);
      assert.ok(routed.ok);
      assert.deepEqual(routed.value, { workspaceId, agentId });
      assert.ok(!(await findInboundAgent("+15550000000")).ok, "an unknown number does not route");

      await db
        .update(schema.phoneNumber)
        .set({ releasedAt: new Date() })
        .where(eq(schema.phoneNumber.id, number.id));
      assert.ok(!(await findInboundAgent(dialled)).ok, "a released number no longer routes");
    });

    it("starts an inbound call in progress, pinned to its agent version", async () => {
      const { callId } = await inboundCall();
      const call = await loadCall(callId);
      assert.ok(call.ok);
      assert.equal(call.value.status, "in_progress");
      assert.equal(call.value.agentVersion, 1);
      assert.notEqual(call.value.startedAt, null);
    });

    // ------------------------------------------------------------ transcript turns

    it("writes turns as given and ignores a retried write", async () => {
      const { callId } = await inboundCall();
      await appendTurn({
        callId,
        sequence: 0,
        role: "user",
        text: "what are your hours?",
        startMs: 1_000,
        endMs: 1_800,
        interrupted: false,
        confidence: 0.94,
      });
      await appendTurn({
        callId,
        sequence: 1,
        role: "agent",
        text: "We're open nine to five.",
        startMs: 2_000,
        endMs: 3_400,
        interrupted: true,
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
      // A retried write must not fail the unique index, which is what makes the write path
      // safe to call again after an acknowledgement is lost.
      await appendTurn({
        callId,
        sequence: 0,
        role: "user",
        text: "a duplicate that must not be inserted",
        startMs: 1_000,
        endMs: 1_800,
        interrupted: false,
      });

      const turns = await db
        .select()
        .from(schema.transcriptTurn)
        .where(eq(schema.transcriptTurn.callId, callId));
      assert.equal(turns.length, 2);

      const userTurn = turns.find((turn) => turn.sequence === 0);
      assert.equal(userTurn?.text, "what are your hours?");
      assert.ok(Math.abs((userTurn?.confidence ?? 0) - 0.94) < 0.001, "confidence persists");

      const agentTurn = turns.find((turn) => turn.sequence === 1);
      assert.equal(agentTurn?.interrupted, true);
      assert.equal(agentTurn?.latencyTranscriberMs, 260);
      assert.equal(agentTurn?.latencyLlmMs, 240);
      assert.equal(agentTurn?.latencySynthesizerMs, 180);
      // As measured, not the sum of the stages (680).
      assert.equal(agentTurn?.latencyTotalMs, 695);
      assert.deepEqual(agentTurn?.toolCalls, [
        {
          toolName: "lookup_hours",
          arguments: { day: "monday" },
          result: { open: "09:00" },
          durationMs: 412,
        },
      ]);
    });

    it("stores nulls for a turn with no latency", async () => {
      const { callId } = await inboundCall();
      await appendTurn({
        callId,
        sequence: 0,
        role: "agent",
        text: "cut off before the first token",
        startMs: 4_000,
        endMs: 4_100,
        interrupted: true,
      });
      const [turn] = await db
        .select()
        .from(schema.transcriptTurn)
        .where(eq(schema.transcriptTurn.callId, callId));
      assert.equal(turn?.text, "cut off before the first token");
      assert.equal(turn?.latencyTranscriberMs, null);
      assert.equal(turn?.latencyTotalMs, null);
    });

    // ------------------------------------------------------------ carrier webhooks

    it("matches a webhook only from the call's own workspace and carrier", async () => {
      const { callId, providerCallId } = await inboundCall();
      const otherTenant = await applyProviderStatus({
        workspaceId: randomUUID(),
        providerCallId,
        telephonyProvider: "twilio",
        status: "completed",
      });
      assert.ok(!otherTenant.ok);
      const otherCarrier = await applyProviderStatus({
        workspaceId,
        providerCallId,
        telephonyProvider: "plivo",
        status: "completed",
      });
      assert.ok(!otherCarrier.ok);
      assert.equal((await readCall(callId)).status, "in_progress");
    });

    it("changes nothing for an unrecognised carrier status, and reports the current one", async () => {
      const { callId, providerCallId } = await dialledCall();
      const unrecognised = await carrierReports(providerCallId, null);
      assert.ok(unrecognised.ok);
      assert.deepEqual(unrecognised.value, { callId, status: "initiated" });
    });

    it("keeps a terminal status but still takes a later webhook's duration", async () => {
      const { callId, providerCallId } = await dialledCall();
      const unanswered = await carrierReports(providerCallId, "no_answer");
      assert.ok(unanswered.ok);
      assert.equal(unanswered.value.status, "no_answer");

      // Carriers send `completed` after `no-answer` on the same call; letting it win would
      // turn every unanswered call into a successful one.
      const later = await carrierReports(providerCallId, "completed", 42);
      assert.ok(later.ok);
      assert.equal(later.value.status, "no_answer");

      const row = await readCall(callId);
      assert.equal(row.status, "no_answer");
      assert.equal(row.durationSec, 42);
      assert.notEqual(row.endedAt, null);
    });

    it("lets one of two racing terminal webhooks win, and reports that one to both", async () => {
      for (let iteration = 0; iteration < 10; iteration += 1) {
        // oxlint-disable-next-line no-await-in-loop -- each iteration races on its own call
        const { callId, providerCallId } = await dialledCall();
        // oxlint-disable-next-line no-await-in-loop -- the two writes race each other, not iterations
        const [unanswered, completed] = await Promise.all([
          carrierReports(providerCallId, "no_answer"),
          carrierReports(providerCallId, "completed"),
        ]);
        assert.ok(unanswered.ok && completed.ok);
        assert.equal(unanswered.value.status, completed.value.status, `iteration ${iteration}`);
        // oxlint-disable-next-line no-await-in-loop -- read after this iteration's race
        assert.equal((await readCall(callId)).status, unanswered.value.status);
      }
    });

    it("sets startedAt when a carrier reports the call answered, only the first time", async () => {
      const { callId, providerCallId } = await dialledCall();
      assert.equal((await readCall(callId)).startedAt, null);

      await carrierReports(providerCallId, "in_progress");
      const answeredAt = (await readCall(callId)).startedAt;
      assert.notEqual(answeredAt, null);

      // Carriers do not guarantee order, so a late `ringing` and a repeat `in-progress` can
      // arrive; the first answer is still when the call started.
      await carrierReports(providerCallId, "ringing");
      await carrierReports(providerCallId, "in_progress");
      const row = await readCall(callId);
      assert.equal(row.status, "in_progress");
      assert.deepEqual(row.startedAt, answeredAt);
    });

    // ------------------------------------------------------------ the carrier accepting

    it("stores the carrier's id on a call already failed without reviving it", async () => {
      const created = await createOutboundCall({
        workspaceId,
        agentId,
        agentVersion: 1,
        telephonyProvider: "twilio",
        fromNumber: randomNumber(),
        toNumber: "+15559990000",
        variables: {},
      });
      assert.ok(created.ok);
      const { callId } = created.value;
      await failCall({ callId, workspaceId, message: "The carrier credentials are missing." });

      await attachProviderCallId({ callId, workspaceId, providerCallId: "CA-late" });
      const row = await readCall(callId);
      assert.equal(row.status, "failed");
      assert.equal(row.providerCallId, "CA-late");
    });

    // ------------------------------------------------------------ the final record

    it("writes the session's outcome and every metric on a call in progress", async () => {
      const { callId } = await inboundCall();
      await finaliseCall({ callId, workspaceId, status: "completed", ...sessionOutcome });

      const row = await readCall(callId);
      assert.equal(row.status, "completed");
      assert.equal(row.hangupReason, "caller_hangup");
      assert.equal(row.durationSec, 42);
      assert.equal(row.turnCount, 3);
      assert.equal(row.userInterruptedAgent, 1);
      assert.equal(row.medianResponseMs, 695);
      assert.notEqual(row.endedAt, null);
    });

    it("keeps a carrier's earlier terminal status and end time, and still writes metrics", async () => {
      const { callId, providerCallId } = await dialledCall();
      await carrierReports(providerCallId, "no_answer");
      const endedAt = (await readCall(callId)).endedAt;
      assert.notEqual(endedAt, null);

      await finaliseCall({ callId, workspaceId, status: "completed", ...sessionOutcome });

      const row = await readCall(callId);
      assert.equal(row.status, "no_answer");
      assert.deepEqual(row.endedAt, endedAt);
      assert.equal(row.turnCount, 3);
      assert.equal(row.hangupReason, "caller_hangup");
    });

    // ------------------------------------------------------------ outbound calls

    it("returns the original call for a retried request with the same key", async () => {
      const key = `store-test-${randomUUID()}`;
      const request = {
        workspaceId,
        agentId,
        agentVersion: 1,
        telephonyProvider: "twilio",
        fromNumber: randomNumber(),
        toNumber: "+15559990000",
        variables: { firstName: "Priya" },
        idempotencyKey: key,
      };
      const first = await createOutboundCall(request);
      const second = await createOutboundCall(request);
      assert.ok(first.ok && second.ok);
      assert.equal(first.value.reused, false);
      assert.equal(second.value.reused, true);
      assert.equal(second.value.callId, first.value.callId);

      const call = await loadCall(first.value.callId);
      assert.ok(call.ok);
      assert.equal(call.value.status, "queued");
      assert.equal(call.value.variables.firstName, "Priya");
    });

    it("inserts two outbound calls that carry no idempotency key", async () => {
      const request = {
        workspaceId,
        agentId,
        agentVersion: 1,
        telephonyProvider: "twilio",
        fromNumber: randomNumber(),
        toNumber: "+15558880000",
        variables: {},
      };
      const first = await createOutboundCall(request);
      const second = await createOutboundCall(request);
      assert.ok(first.ok && second.ok);
      assert.notEqual(first.value.callId, second.value.callId);
    });

    // ------------------------------------------------------------ browser test calls

    it("limits running web calls, cancels stale ones and keeps a started one's slot", async () => {
      const tenant = await createTenant();
      const webCall = (staleBefore: Date) =>
        createWebCall({ ...tenant, agentVersion: 1, limit: 2, staleBefore });
      const longAgo = new Date(Date.now() - 60_000);

      const first = await webCall(longAgo);
      const second = await webCall(longAgo);
      const third = await webCall(longAgo);
      assert.ok(first.ok && second.ok);
      assert.ok(!third.ok);
      assert.equal(third.error.code, "rate_limited");

      const queued = await loadCall(first.value.callId);
      assert.ok(queued.ok);
      assert.equal(queued.value.status, "queued");
      assert.equal(queued.value.direction, "web");
      assert.equal(queued.value.telephonyProvider, "web");
      assert.equal(queued.value.fromNumber, null);

      const started = await recordMediaConnected({
        callId: first.value.callId,
        workspaceId: tenant.workspaceId,
        direction: "web",
        status: "queued",
      });
      assert.ok(started.ok);
      assert.equal(started.value.status, "in_progress");

      // Every queued web call counts as abandoned once `staleBefore` is in the future. The
      // second is cancelled, the started one keeps its slot, and so one slot frees up.
      const afterStale = await webCall(new Date(Date.now() + 60_000));
      assert.ok(afterStale.ok);
      const abandoned = await readCall(second.value.callId);
      assert.equal(abandoned.status, "canceled");
      assert.equal(abandoned.errorMessage, "The browser never connected to this test call.");
      assert.notEqual(abandoned.endedAt, null);
      assert.equal((await readCall(first.value.callId)).status, "in_progress");
    });

    it("starts a browser call once when its media connects, and never revives a cancelled one", async () => {
      const tenant = await createTenant();
      const webCall = (staleBefore: Date) =>
        createWebCall({ ...tenant, agentVersion: 1, limit: 5, staleBefore });
      const longAgo = new Date(Date.now() - 60_000);

      const browser = await webCall(longAgo);
      assert.ok(browser.ok);
      const connect = () =>
        recordMediaConnected({
          callId: browser.value.callId,
          workspaceId: tenant.workspaceId,
          direction: "web",
          // What the caller loaded before the media connected.
          status: "queued",
        });

      const first = await connect();
      assert.ok(first.ok);
      assert.equal(first.value.status, "in_progress");
      const startedAt = (await readCall(browser.value.callId)).startedAt;
      assert.notEqual(startedAt, null);

      const again = await connect();
      assert.ok(again.ok);
      assert.equal(again.value.status, "in_progress");
      assert.deepEqual((await readCall(browser.value.callId)).startedAt, startedAt);

      const swept = await webCall(longAgo);
      assert.ok(swept.ok);
      await webCall(new Date(Date.now() + 60_000));
      const late = await recordMediaConnected({
        callId: swept.value.callId,
        workspaceId: tenant.workspaceId,
        direction: "web",
        status: "queued",
      });
      assert.ok(late.ok);
      assert.equal(late.value.status, "canceled");
      assert.equal((await readCall(swept.value.callId)).status, "canceled");
    });

    it("leaves a carrier call's status to the carrier when its media connects", async () => {
      const { callId } = await inboundCall();
      const beforeConnect = await readCall(callId);
      const connected = await recordMediaConnected({
        callId,
        workspaceId,
        direction: "inbound",
        status: "ringing",
      });
      assert.ok(connected.ok);
      assert.equal(connected.value.status, "ringing", "the passed status comes back unchanged");
      const afterConnect = await readCall(callId);
      assert.equal(afterConnect.status, beforeConnect.status);
      assert.deepEqual(afterConnect.startedAt, beforeConnect.startedAt);
    });

    it("reports a call that does not exist when a browser's media connects", async () => {
      const missing = await recordMediaConnected({
        callId: randomUUID(),
        workspaceId,
        direction: "web",
        status: "queued",
      });
      assert.ok(!missing.ok);
      assert.equal(missing.error.code, "not_found");
    });

    // ------------------------------------------------------------ failing before a session

    it("leaves a cancelled browser call as it is when it fails late", async () => {
      const tenant = await createTenant();
      const browser = await createWebCall({
        ...tenant,
        agentVersion: 1,
        limit: 5,
        staleBefore: new Date(Date.now() - 60_000),
      });
      assert.ok(browser.ok);
      await createWebCall({
        ...tenant,
        agentVersion: 1,
        limit: 5,
        staleBefore: new Date(Date.now() + 60_000),
      });
      assert.equal((await readCall(browser.value.callId)).status, "canceled");

      await failCall({
        callId: browser.value.callId,
        workspaceId: tenant.workspaceId,
        message: "Deepgram is not connected.",
      });
      const row = await readCall(browser.value.callId);
      assert.equal(row.status, "canceled");
      assert.equal(row.errorMessage, "The browser never connected to this test call.");
      assert.equal(row.hangupReason, null);
    });

    it("fails a call that has not finished", async () => {
      const { callId } = await dialledCall();
      await failCall({ callId, workspaceId, message: "Deepgram is not connected." });
      const row = await readCall(callId);
      assert.equal(row.status, "failed");
      assert.equal(row.hangupReason, "provider_failure");
      assert.equal(row.errorMessage, "Deepgram is not connected.");
      assert.notEqual(row.endedAt, null);
    });
  },
);
