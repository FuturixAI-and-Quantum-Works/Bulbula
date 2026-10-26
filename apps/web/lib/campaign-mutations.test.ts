import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  campaignBriefSchema,
  defaultAgentConfig,
  emptyCampaignBrief,
  type CampaignStatus,
  type ContactStatus,
} from "@voxai/core";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { appendAgentVersion, archiveWorkspaceAgent } from "./agent-lifecycle";
import { changeCampaignStatus, createWorkspaceCampaign } from "./campaign-mutations";

/**
 * Campaign mutations against a real database.
 *
 * The conditional status write and the contact sweep only mean anything against
 * Postgres. Runs in this package's own database (see `prepareTestDatabase`), which other
 * web test files share, so every test makes its own workspace and nothing is deleted
 * globally. Skipped locally when `TEST_DATABASE_URL` is unset; CI fails rather than
 * skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

const userId = "user-campaign-test";
const now = new Date("2026-10-14T09:00:00Z");

const blockedCountSchema = z.object({ blocked: z.number() });

describe(
  "campaign mutations",
  { skip: testDatabaseUrl === undefined && "TEST_DATABASE_URL is not set" },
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
      const slug = `campaign-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Campaigns", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Campaigns", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      return workspace.id;
    }

    /** An agent, saved once unless `isDraft`, so a campaign can call with it. */
    async function createAgent(workspaceId: string, isDraft = false): Promise<string> {
      const [agent] = await db
        .insert(schema.agent)
        .values({ workspaceId, name: `Agent ${randomUUID()}` })
        .returning({ id: schema.agent.id });
      assert.ok(agent);
      if (!isDraft) {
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
      }
      return agent.id;
    }

    async function createNumber(workspaceId: string): Promise<string> {
      const e164 = `+1555${randomInt(0, 10_000_000).toString().padStart(7, "0")}`;
      const [number] = await db
        .insert(schema.phoneNumber)
        .values({ workspaceId, e164, provider: "twilio" })
        .returning({ id: schema.phoneNumber.id });
      assert.ok(number);
      return number.id;
    }

    async function createCampaign(
      workspaceId: string,
      agentId: string,
      status: CampaignStatus,
      contacts: readonly ContactStatus[] = ["pending"],
    ): Promise<string> {
      const [campaign] = await db
        .insert(schema.campaign)
        .values({ workspaceId, agentId, name: "Renewals", status })
        .returning({ id: schema.campaign.id });
      assert.ok(campaign);
      if (contacts.length > 0) {
        await db.insert(schema.campaignContact).values(
          contacts.map((contactStatus) => ({
            campaignId: campaign.id,
            toNumber: "+14155550100",
            status: contactStatus,
          })),
        );
      }
      return campaign.id;
    }

    async function campaignRow(campaignId: string) {
      const rows = await db
        .select({ status: schema.campaign.status, startedAt: schema.campaign.startedAt })
        .from(schema.campaign)
        .where(eq(schema.campaign.id, campaignId));
      return rows[0];
    }

    /** Waits until `count` campaign updates in this database are blocked on a lock. */
    async function waitForBlockedCampaignUpdates(count: number): Promise<void> {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop -- polling, one probe at a time
        const result = await db.execute(sql`
          select count(*)::int as blocked from pg_stat_activity
          where datname = current_database()
            and wait_event_type = 'Lock'
            and query ilike 'update "campaign"%'
        `);
        const blocked = blockedCountSchema.parse(result.rows[0]).blocked;
        if (blocked >= count) return;
        // eslint-disable-next-line no-await-in-loop -- polling, one probe at a time
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out waiting for ${count} blocked campaign updates.`);
    }

    const start = (workspaceId: string, campaignId: string) =>
      changeCampaignStatus(db, { workspaceId, campaignId, next: "running", now });

    it("refuses to start a campaign whose agent is archived", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const campaignId = await createCampaign(workspaceId, agentId, "draft");
      await archiveWorkspaceAgent(db, { workspaceId, agentId });

      assert.deepEqual(await start(workspaceId, campaignId), {
        status: "error",
        message: "This campaign's agent has been archived, so it cannot place calls.",
      });
      assert.equal((await campaignRow(campaignId))?.status, "draft");
    });

    it("refuses to start a campaign whose agent was never saved", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId, true);
      const campaignId = await createCampaign(workspaceId, agentId, "draft");

      assert.deepEqual(await start(workspaceId, campaignId), {
        status: "error",
        message:
          "This campaign's agent has no saved version yet, so it cannot place calls. Open the agent and save it first.",
      });
    });

    it("refuses to start a campaign with no contacts", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const campaignId = await createCampaign(workspaceId, agentId, "draft", []);

      assert.deepEqual(await start(workspaceId, campaignId), {
        status: "error",
        message: "This campaign has no contacts. Upload a list before starting it.",
      });
    });

    it("starts a draft campaign and records when", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const campaignId = await createCampaign(workspaceId, agentId, "draft");

      assert.deepEqual(await start(workspaceId, campaignId), { status: "ok" });
      assert.deepEqual(await campaignRow(campaignId), { status: "running", startedAt: now });
    });

    async function runJobsFor(campaignId: string) {
      return db
        .select({ id: schema.job.id, payload: schema.job.payload })
        .from(schema.job)
        .where(
          and(
            eq(schema.job.kind, "campaign.run"),
            eq(schema.job.idempotencyKey, `campaign-run:${campaignId}`),
          ),
        );
    }

    it("queues one campaign run when a draft starts", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const campaignId = await createCampaign(workspaceId, agentId, "draft");

      assert.deepEqual(await start(workspaceId, campaignId), { status: "ok" });

      assert.equal((await campaignRow(campaignId))?.status, "running");
      const jobs = await runJobsFor(campaignId);
      assert.equal(jobs.length, 1);
      assert.deepEqual(jobs[0]?.payload, { workspaceId, campaignId });
    });

    it("adds no second run when a started campaign is started again", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const campaignId = await createCampaign(workspaceId, agentId, "draft");
      assert.deepEqual(await start(workspaceId, campaignId), { status: "ok" });

      const again = await start(workspaceId, campaignId);

      assert.equal(again.status, "error");
      assert.equal((await runJobsFor(campaignId)).length, 1);
    });

    it("queues the run when a campaign is created to start now", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);

      const result = await createWorkspaceCampaign(db, {
        workspaceId,
        userId,
        campaign: {
          agentId,
          name: "Renewals",
          brief: emptyCampaignBrief,
          fromNumberIds: [],
          concurrency: 10,
          contacts: [{ toNumber: "+14155550100", variables: {} }],
        },
        startNow: true,
        now,
      });

      assert.equal(result.status, "created");
      const campaignId = result.status === "created" ? result.campaignId : "";
      assert.equal((await runJobsFor(campaignId)).length, 1);
    });

    it("stores the brief: the goal, the fields to collect and the outcomes", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const brief = campaignBriefSchema.parse({
        goal: "Agree a date to pay with {name}.",
        fields: [{ key: "payment_date", label: "Payment date", type: "date", required: true }],
        outcomes: [{ key: "promised", label: "Promised to pay", isSuccess: true }],
      });

      const result = await createWorkspaceCampaign(db, {
        workspaceId,
        userId,
        campaign: {
          agentId,
          name: "EMI reminders",
          brief,
          fromNumberIds: [],
          concurrency: 5,
          contacts: [{ toNumber: "+14155550100", variables: { name: "Ravi" } }],
        },
        startNow: false,
        now,
      });

      assert.equal(result.status, "created");
      const [stored] = await db
        .select({
          goal: schema.campaign.goal,
          fields: schema.campaign.collectFields,
          outcomes: schema.campaign.outcomes,
        })
        .from(schema.campaign)
        .where(eq(schema.campaign.id, result.status === "created" ? result.campaignId : ""));
      assert.deepEqual(stored, brief);
    });

    it("lets only one of two concurrent transitions apply", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const campaignId = await createCampaign(workspaceId, agentId, "running");

      /*
        Both transitions must read `running` before either writes, or the second simply
        sees the first's result and the race is never exercised. So a third transaction
        holds the row lock: both reads go through (a plain select does not wait on it),
        both updates queue behind it, and it is released only once both are waiting.
      */
      const pending = await db.transaction(async (tx) => {
        await tx
          .select({ id: schema.campaign.id })
          .from(schema.campaign)
          .where(eq(schema.campaign.id, campaignId))
          .for("update");
        const transitions = [
          changeCampaignStatus(db, { workspaceId, campaignId, next: "paused", now }),
          changeCampaignStatus(db, { workspaceId, campaignId, next: "aborted", now }),
        ];
        await waitForBlockedCampaignUpdates(2);
        return transitions;
      });
      const results = await Promise.all(pending);

      assert.equal(results.filter((result) => result.status === "ok").length, 1);
      assert.deepEqual(
        results.find((result) => result.status === "error"),
        {
          status: "error",
          message:
            "Someone else changed this campaign a moment ago. Reload to see where it is now.",
        },
      );
    });

    it("skips pending contacts on abort and leaves a dialling one alone", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const campaignId = await createCampaign(workspaceId, agentId, "running", [
        "pending",
        "dialing",
      ]);

      assert.deepEqual(
        await changeCampaignStatus(db, { workspaceId, campaignId, next: "aborted", now }),
        { status: "ok" },
      );
      const contacts = await db
        .select({ status: schema.campaignContact.status })
        .from(schema.campaignContact)
        .where(eq(schema.campaignContact.campaignId, campaignId));
      assert.deepEqual(contacts.map((contact) => contact.status).toSorted(), [
        "dialing",
        "skipped",
      ]);
    });

    it("refuses a number from another workspace and creates nothing", async () => {
      const workspaceId = await createWorkspace();
      const otherWorkspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const foreignNumber = await createNumber(otherWorkspaceId);

      const result = await createWorkspaceCampaign(db, {
        workspaceId,
        userId,
        campaign: {
          agentId,
          name: "Renewals",
          brief: emptyCampaignBrief,
          fromNumberIds: [foreignNumber],
          concurrency: 10,
          contacts: [{ toNumber: "+14155550100", variables: {} }],
        },
        startNow: false,
        now,
      });

      assert.deepEqual(result, {
        status: "error",
        message:
          "One of the selected numbers is not available in this workspace. Reload and pick again.",
      });
      const campaigns = await db
        .select({ id: schema.campaign.id })
        .from(schema.campaign)
        .where(eq(schema.campaign.workspaceId, workspaceId));
      assert.equal(campaigns.length, 0);
    });

    it("does not find another workspace's campaign", async () => {
      const workspaceId = await createWorkspace();
      const otherWorkspaceId = await createWorkspace();
      const agentId = await createAgent(otherWorkspaceId);
      const foreignCampaign = await createCampaign(otherWorkspaceId, agentId, "draft");

      assert.deepEqual(await start(workspaceId, foreignCampaign), {
        status: "error",
        message: "That campaign no longer exists.",
      });
      assert.equal((await campaignRow(foreignCampaign))?.status, "draft");
    });
  },
);
