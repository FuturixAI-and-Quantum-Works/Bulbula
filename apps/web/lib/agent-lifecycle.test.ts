import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { agentCallability, defaultAgentConfig, runnableAgentConfigSchema } from "@voxai/core";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { and, eq } from "drizzle-orm";
import {
  appendAgentVersion,
  archiveWorkspaceAgent,
  createWorkspaceAgent,
  duplicateWorkspaceAgent,
  loadAgentLifecycleState,
  pointNumberAtAgent,
  revertAgentVersion,
  setAgentNumber,
  type AgentSnapshot,
} from "./agent-lifecycle";

/**
 * The agent lifecycle module against a real database.
 *
 * The row lock, the archive refusal and the binding rules only mean anything against
 * Postgres. Runs in this package's own database (see `prepareTestDatabase`), which
 * other web test files may share, so every test makes its own workspace and nothing
 * is deleted globally. Skipped locally when `TEST_DATABASE_URL` is unset; CI fails
 * rather than skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

const userId = "user-lifecycle-test";

const snapshot: AgentSnapshot = {
  config: {
    ...defaultAgentConfig,
    synthesizer: { ...defaultAgentConfig.synthesizer, voiceId: "voice-1" },
  },
  systemPrompt: "You are a test agent.",
  localizedPrompts: null,
};

describe(
  "agent lifecycle",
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
      const slug = `lifecycle-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Lifecycle", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Lifecycle", slug })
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
      return agent.id;
    }

    async function createNumber(workspaceId: string, releasedAt: Date | null = null) {
      const e164 = `+1555${randomInt(0, 10_000_000).toString().padStart(7, "0")}`;
      const [number] = await db
        .insert(schema.phoneNumber)
        .values({ workspaceId, e164, provider: "twilio", releasedAt })
        .returning({ id: schema.phoneNumber.id });
      assert.ok(number);
      return number.id;
    }

    async function inboundAgentOf(numberId: string): Promise<string | null | undefined> {
      const rows = await db
        .select({ inboundAgentId: schema.phoneNumber.inboundAgentId })
        .from(schema.phoneNumber)
        .where(eq(schema.phoneNumber.id, numberId));
      return rows[0]?.inboundAgentId;
    }

    async function versionRows(agentId: string) {
      return db
        .select({
          version: schema.agentVersion.version,
          systemPrompt: schema.agentVersion.systemPrompt,
          changeNote: schema.agentVersion.changeNote,
        })
        .from(schema.agentVersion)
        .where(eq(schema.agentVersion.agentId, agentId))
        .orderBy(schema.agentVersion.version);
    }

    const save = (workspaceId: string, agentId: string, systemPrompt = snapshot.systemPrompt) =>
      appendAgentVersion(db, {
        workspaceId,
        agentId,
        userId,
        snapshot: { ...snapshot, systemPrompt },
        changeNote: null,
      });

    it("uses a runnable fixture config, so a revert failure is the module's", () => {
      assert.equal(runnableAgentConfigSchema.safeParse(snapshot.config).success, true);
    });

    it("gives two concurrent saves consecutive versions", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);

      const results = await Promise.all([save(workspaceId, agentId), save(workspaceId, agentId)]);
      const versions = results
        .map((result) => (result.status === "saved" ? result.version : -1))
        .toSorted((a, b) => a - b);

      assert.deepEqual(versions, [1, 2]);
      assert.deepEqual(await loadAgentLifecycleState(db, { workspaceId, agentId }), {
        archivedAt: null,
        currentVersion: 2,
      });
      assert.equal((await versionRows(agentId)).length, 2);
    });

    it("refuses to save an archived agent and leaves it without a version", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      await save(workspaceId, agentId);
      await archiveWorkspaceAgent(db, { workspaceId, agentId });

      assert.deepEqual(await save(workspaceId, agentId), { status: "archived" });

      const state = await loadAgentLifecycleState(db, { workspaceId, agentId });
      assert.equal(state?.currentVersion, null);
      assert.equal((await versionRows(agentId)).length, 1);
    });

    it("archives idempotently and unbinds the agent's number", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const numberId = await createNumber(workspaceId);
      assert.deepEqual(await setAgentNumber(db, { workspaceId, agentId, numberId }), {
        status: "bound",
      });

      assert.deepEqual(await archiveWorkspaceAgent(db, { workspaceId, agentId }), {
        status: "archived",
      });
      assert.equal(await inboundAgentOf(numberId), null);
      assert.deepEqual(
        agentCallability(await loadAgentLifecycleState(db, { workspaceId, agentId })),
        { status: "archived" },
      );
      assert.deepEqual(await archiveWorkspaceAgent(db, { workspaceId, agentId }), {
        status: "archived",
      });
    });

    it("moves a number to another agent from the Numbers page, leaving the first unbound", async () => {
      const workspaceId = await createWorkspace();
      const agentA = await createAgent(workspaceId);
      const agentB = await createAgent(workspaceId);
      const numberId = await createNumber(workspaceId);

      await setAgentNumber(db, { workspaceId, agentId: agentA, numberId });
      assert.deepEqual(await pointNumberAtAgent(db, { workspaceId, numberId, agentId: agentB }), {
        status: "bound",
      });

      assert.equal(await inboundAgentOf(numberId), agentB);
      const pointingAtA = await db
        .select({ id: schema.phoneNumber.id })
        .from(schema.phoneNumber)
        .where(
          and(
            eq(schema.phoneNumber.workspaceId, workspaceId),
            eq(schema.phoneNumber.inboundAgentId, agentA),
          ),
        );
      assert.equal(pointingAtA.length, 0);
    });

    it("rebinding from the agent builder releases the agent's previous number", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const first = await createNumber(workspaceId);
      const second = await createNumber(workspaceId);

      await setAgentNumber(db, { workspaceId, agentId, numberId: first });
      await setAgentNumber(db, { workspaceId, agentId, numberId: second });

      assert.equal(await inboundAgentOf(first), null);
      assert.equal(await inboundAgentOf(second), agentId);
    });

    it("refuses to point a number at another workspace's agent", async () => {
      const workspaceId = await createWorkspace();
      const otherWorkspaceId = await createWorkspace();
      const foreignAgent = await createAgent(otherWorkspaceId);
      const numberId = await createNumber(workspaceId);

      assert.deepEqual(
        await pointNumberAtAgent(db, { workspaceId, numberId, agentId: foreignAgent }),
        { status: "agent_unavailable" },
      );
      assert.equal(await inboundAgentOf(numberId), null);
    });

    it("refuses a released number from the builder and keeps the current binding", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      const current = await createNumber(workspaceId);
      const released = await createNumber(workspaceId, new Date());
      await setAgentNumber(db, { workspaceId, agentId, numberId: current });

      assert.deepEqual(await setAgentNumber(db, { workspaceId, agentId, numberId: released }), {
        status: "number_unavailable",
      });
      assert.equal(await inboundAgentOf(current), agentId);
      assert.equal(await inboundAgentOf(released), null);
    });

    it("reverts by appending a copy of the old version", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      await save(workspaceId, agentId, "one");
      await save(workspaceId, agentId, "two");

      assert.deepEqual(await revertAgentVersion(db, { workspaceId, agentId, userId, version: 1 }), {
        status: "saved",
        version: 3,
      });
      const third = (await versionRows(agentId)).find((row) => row.version === 3);
      assert.equal(third?.systemPrompt, "one");
      assert.equal(third?.changeNote, "Reverted to version 1");

      assert.deepEqual(
        await revertAgentVersion(db, { workspaceId, agentId, userId, version: 99 }),
        { status: "version_missing" },
      );
    });

    it("answers a duplicate name on create with the name field's error", async () => {
      const workspaceId = await createWorkspace();
      const create = () =>
        createWorkspaceAgent(db, { workspaceId, userId, name: "Front desk", description: null });

      assert.equal((await create()).status, "created");
      assert.deepEqual(await create(), {
        status: "invalid",
        message: "That name is taken.",
        fieldErrors: { name: "An agent in this workspace already has this name." },
      });
    });

    it("copies the live version as version 1 of the copy", async () => {
      const workspaceId = await createWorkspace();
      const agentId = await createAgent(workspaceId);
      await save(workspaceId, agentId, "one");
      await save(workspaceId, agentId, "two");
      const [source] = await db
        .select({ name: schema.agent.name })
        .from(schema.agent)
        .where(eq(schema.agent.id, agentId));
      assert.ok(source);

      const copy = await duplicateWorkspaceAgent(db, { workspaceId, agentId, userId, now: 1 });
      assert.equal(copy.status, "created");
      const copyId = copy.status === "created" ? copy.agentId : "";

      assert.deepEqual(await versionRows(copyId), [
        { version: 1, systemPrompt: "two", changeNote: `Copied from ${source.name}` },
      ]);
      assert.deepEqual(await loadAgentLifecycleState(db, { workspaceId, agentId: copyId }), {
        archivedAt: null,
        currentVersion: 1,
      });
    });

    it("refuses to copy another workspace's agent", async () => {
      const workspaceId = await createWorkspace();
      const otherWorkspaceId = await createWorkspace();
      const foreignAgent = await createAgent(otherWorkspaceId);

      assert.deepEqual(
        await duplicateWorkspaceAgent(db, { workspaceId, agentId: foreignAgent, userId, now: 1 }),
        { status: "error", message: "That agent no longer exists." },
      );
    });

    it("does not see another workspace's agent", async () => {
      const workspaceId = await createWorkspace();
      const otherWorkspaceId = await createWorkspace();
      const foreignAgent = await createAgent(otherWorkspaceId);

      assert.equal(
        await loadAgentLifecycleState(db, { workspaceId, agentId: foreignAgent }),
        undefined,
      );
    });
  },
);
