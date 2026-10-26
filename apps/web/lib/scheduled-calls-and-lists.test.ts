import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { callPlaceKey, defaultAgentConfig, emptyCampaignBrief } from "@voxai/core";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { and, eq } from "drizzle-orm";
import { appendAgentVersion } from "./agent-lifecycle";
import { createWorkspaceAudience, deleteWorkspaceAudience } from "./audiences";
import { campaignCost, saveWorkspaceRates, loadRates } from "./call-costs";
import { createWorkspaceCampaign } from "./campaign-mutations";
import { cancelScheduledCall, scheduleWorkspaceCall } from "./scheduled-calls";

/**
 * Scheduling a single call, saving and reusing a contact list, and pricing a campaign,
 * against a real database. Runs in this package's own database, which other web test files
 * share, so every test makes its own workspace. Skipped locally when `TEST_DATABASE_URL` is
 * unset; CI fails rather than skipping.
 */

const userId = "user-calls-lists-test";
const now = new Date("2026-10-26T10:00:00Z");

describe(
  "scheduled calls, contact lists and campaign costs",
  { skip: process.env.TEST_DATABASE_URL === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;

    before(async () => {
      const prepared = await prepareTestDatabase("web");
      assert.ok(prepared);
      db = prepared;
    });

    after(async () => {
      await closeDb();
    });

    async function createWorkspace(): Promise<string> {
      const organizationId = randomUUID();
      const slug = `lists-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Lists", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Lists", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      return workspace.id;
    }

    async function createAgent(workspaceId: string): Promise<string> {
      const [agent] = await db
        .insert(schema.agent)
        .values({ workspaceId, name: `Agent ${randomUUID()}` })
        .returning({ id: schema.agent.id });
      assert.ok(agent);
      await appendAgentVersion(db, {
        workspaceId,
        agentId: agent.id,
        userId,
        snapshot: {
          config: {
            ...defaultAgentConfig,
            synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1" },
          },
          systemPrompt: "You are a test agent.",
          localizedPrompts: null,
        },
        changeNote: null,
      });
      return agent.id;
    }

    // ------------------------------------------------------------ scheduled

    it("schedules a call and queues its dial for the chosen time", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const at = new Date("2026-10-26T11:30:00Z");

      const result = await scheduleWorkspaceCall(db, {
        workspaceId,
        userId,
        agentId,
        toNumber: "+91 87663-15644",
        fromNumberId: null,
        variables: { name: "Ravi" },
        scheduledAt: at,
        now,
      });

      assert.equal(result.status, "scheduled");
      const id = result.status === "scheduled" ? result.scheduledCallId : "";
      const [row] = await db
        .select()
        .from(schema.scheduledCall)
        .where(eq(schema.scheduledCall.id, id));
      assert.equal(row?.toNumber, "+918766315644");
      assert.equal(row?.status, "pending");
      const [job] = await db
        .select({ runAt: schema.job.runAt })
        .from(schema.job)
        .where(eq(schema.job.idempotencyKey, callPlaceKey(id)));
      assert.equal(job?.runAt.toISOString(), at.toISOString());
    });

    it("refuses a number with no country code, and a time already past", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const base = {
        workspaceId,
        userId,
        agentId,
        fromNumberId: null,
        variables: {},
        now,
      };

      const noCountry = await scheduleWorkspaceCall(db, {
        ...base,
        toNumber: "8766315644",
        scheduledAt: now,
      });
      assert.equal(noCountry.status === "error" ? noCountry.field : null, "toNumber");

      const past = await scheduleWorkspaceCall(db, {
        ...base,
        toNumber: "+918766315644",
        scheduledAt: new Date(now.getTime() - 3_600_000),
      });
      assert.equal(past.status === "error" ? past.field : null, "scheduledAt");
    });

    it("cancels a pending call, and not one already being dialled", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const scheduled = await scheduleWorkspaceCall(db, {
        workspaceId,
        userId,
        agentId,
        toNumber: "+918766315644",
        fromNumberId: null,
        variables: {},
        scheduledAt: now,
        now,
      });
      const id = scheduled.status === "scheduled" ? scheduled.scheduledCallId : "";

      await db
        .update(schema.scheduledCall)
        .set({ status: "placing" })
        .where(eq(schema.scheduledCall.id, id));
      assert.equal((await cancelScheduledCall(db, { workspaceId, scheduledCallId: id })).status, "error");

      await db
        .update(schema.scheduledCall)
        .set({ status: "pending" })
        .where(eq(schema.scheduledCall.id, id));
      assert.equal((await cancelScheduledCall(db, { workspaceId, scheduledCallId: id })).status, "ok");
    });

    // ---------------------------------------------------------------- lists

    it("saves a list once and creates a campaign from it, which keeps its own copy", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const saved = await createWorkspaceAudience(db, {
        workspaceId,
        userId,
        name: "Overdue EMIs",
        contacts: [
          { toNumber: "+918766315644", variables: { name: "Ravi", amount_due: "4500" } },
          { toNumber: "+919845012345", variables: { name: "Priya", amount_due: "1200" } },
        ],
      });
      assert.equal(saved.status, "created");
      const audienceId = saved.status === "created" ? saved.audienceId : "";

      const campaign = await createWorkspaceCampaign(db, {
        workspaceId,
        userId,
        campaign: {
          agentId,
          name: "October reminders",
          brief: emptyCampaignBrief,
          fromNumberIds: [],
          concurrency: 5,
          contacts: [],
        },
        audienceId,
        startNow: false,
        now,
      });
      assert.equal(campaign.status, "created");
      const campaignId = campaign.status === "created" ? campaign.campaignId : "";

      // Deleting the list leaves the campaign's contacts where they are.
      assert.equal((await deleteWorkspaceAudience(db, { workspaceId, audienceId })).status, "ok");
      const contacts = await db
        .select({ variables: schema.campaignContact.variables })
        .from(schema.campaignContact)
        .where(eq(schema.campaignContact.campaignId, campaignId));
      assert.deepEqual(
        contacts.map((contact) => contact.variables["name"]).toSorted(),
        ["Priya", "Ravi"],
      );
    });

    it("will not create a campaign from another workspace's list", async () => {
      const owner = await createWorkspace();
      const saved = await createWorkspaceAudience(db, {
        workspaceId: owner,
        userId,
        name: "Theirs",
        contacts: [{ toNumber: "+918766315644", variables: {} }],
      });
      const audienceId = saved.status === "created" ? saved.audienceId : "";
      const intruder = await createWorkspace();
      const agentId = await createAgent(intruder);

      const result = await createWorkspaceCampaign(db, {
        workspaceId: intruder,
        userId,
        campaign: {
          agentId,
          name: "Borrowed",
          brief: emptyCampaignBrief,
          fromNumberIds: [],
          concurrency: 5,
          contacts: [],
        },
        audienceId,
        startNow: false,
        now,
      });
      assert.equal(result.status, "error");
    });

    // ---------------------------------------------------------------- costs

    it("prices a campaign's calls at the workspace's rates", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const [campaign] = await db
        .insert(schema.campaign)
        .values({ workspaceId, agentId, name: "Priced" })
        .returning({ id: schema.campaign.id });
      assert.ok(campaign);
      const usage = {
        sttSeconds: 60,
        llmInputTokens: 1_000_000,
        llmOutputTokens: 0,
        ttsCharacters: 1_000,
        telephonySeconds: 60,
        providers: { stt: "sarvam", llm: "sarvam", tts: "sarvam", telephony: "vobiz" },
      };
      for (let index = 0; index < 2; index += 1) {
        // oxlint-disable-next-line no-await-in-loop -- two rows, in order
        await db.insert(schema.call).values({
          workspaceId,
          agentId,
          agentVersion: 1,
          batchId: campaign.id,
          direction: "outbound",
          status: "completed",
          telephonyProvider: "vobiz",
          usage,
        });
      }
      const saved = await saveWorkspaceRates(db, {
        workspaceId,
        currency: "INR",
        rates: [
          { provider: "sarvam", kind: "stt", amount: 0.5 },
          { provider: "sarvam", kind: "llm_input", amount: 10 },
          { provider: "sarvam", kind: "tts", amount: 2 },
          { provider: "vobiz", kind: "telephony", amount: 0.6 },
        ],
      });
      assert.equal(saved.status, "saved");

      const cost = await campaignCost(db, {
        workspaceId,
        campaignId: campaign.id,
        rates: await loadRates(db, workspaceId),
      });
      assert.ok(cost);
      assert.equal(cost.calls, 2);
      // Each call: 0.5 + 10 + 2 + 0.6 = 13.1, so 26.2 for two.
      assert.equal(Math.round(cost.total * 100) / 100, 26.2);
      assert.equal(cost.isComplete, true);

      const [stored] = await db
        .select({ currency: schema.workspace.currency })
        .from(schema.workspace)
        .where(and(eq(schema.workspace.id, workspaceId)));
      assert.equal(stored?.currency, "INR");
    });
  },
);
