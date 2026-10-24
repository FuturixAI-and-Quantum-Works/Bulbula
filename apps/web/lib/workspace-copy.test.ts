import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { defaultAgentConfig, knowledgeIngestKey, toolSchema, type AgentConfig } from "@voxai/core";
import {
  closeDb,
  decryptCredential,
  getCredential,
  putCredential,
  schema,
  type Database,
} from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { and, asc, eq } from "drizzle-orm";
import {
  copyWorkspaceSetup,
  rehomeToolDefinition,
  remapAgentConfig,
  type WorkspaceCopyOptions,
} from "./workspace-copy";

/**
 * Setting up a new workspace from an existing one.
 *
 * The pure remapping runs everywhere. The copy itself runs against a real database in this
 * package's own database (see `prepareTestDatabase`), which other web test files share, so
 * every test makes its own workspaces. Skipped locally when `TEST_DATABASE_URL` is unset;
 * CI fails rather than skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

function httpTool(overrides: { id: string; workspaceId: string; credentialId?: string }) {
  const tool = toolSchema.parse({
    id: overrides.id,
    workspaceId: overrides.workspaceId,
    name: "look_up_order",
    description: "Looks up an order by number.",
    parameters: { type: "object", properties: {} },
    createdAt: new Date(),
    updatedAt: new Date(),
    kind: "http",
    http: { method: "GET", url: "https://example.com/orders" },
  });
  if (overrides.credentialId === undefined || tool.kind !== "http") {
    return tool;
  }
  return { ...tool, http: { ...tool.http, credentialId: overrides.credentialId } };
}

/** A stored-width vector whose first component tells copies apart. */
function vector(first: number): number[] {
  return Array.from({ length: 1536 }, (_, index) => (index === 0 ? first : 0));
}

describe("remapAgentConfig", () => {
  it("points knowledge base and tool ids at the copies and drops the ones not copied", () => {
    const [keptBase, droppedBase, tool] = [randomUUID(), randomUUID(), randomUUID()];
    const config: AgentConfig = {
      ...defaultAgentConfig,
      knowledgeBaseIds: [keptBase, droppedBase],
      toolIds: [tool],
    };

    const remapped = remapAgentConfig(config, {
      knowledgeBaseIds: new Map([[keptBase, "copied-base"]]),
      toolIds: new Map([[tool, "copied-tool"]]),
    });

    assert.deepEqual(remapped.knowledgeBaseIds, ["copied-base"]);
    assert.deepEqual(remapped.toolIds, ["copied-tool"]);
    assert.deepEqual(remapped.llm, config.llm);
  });
});

describe("rehomeToolDefinition", () => {
  it("rewrites the tool's own ids and its credential", () => {
    const credential = randomUUID();
    const copiedCredential = randomUUID();
    const definition = httpTool({
      id: randomUUID(),
      workspaceId: randomUUID(),
      credentialId: credential,
    });
    const target = { id: randomUUID(), workspaceId: randomUUID() };

    const rehomed = rehomeToolDefinition(definition, {
      ...target,
      credentialIds: new Map([[credential, copiedCredential]]),
    });

    assert.equal(rehomed.id, target.id);
    assert.equal(rehomed.workspaceId, target.workspaceId);
    assert.ok(rehomed.kind === "http");
    assert.equal(rehomed.http.credentialId, copiedCredential);
  });

  it("drops a credential that was not copied rather than pointing at the old workspace", () => {
    const definition = httpTool({
      id: randomUUID(),
      workspaceId: randomUUID(),
      credentialId: randomUUID(),
    });

    const rehomed = rehomeToolDefinition(definition, {
      id: randomUUID(),
      workspaceId: randomUUID(),
      credentialIds: new Map(),
    });

    assert.ok(rehomed.kind === "http");
    assert.equal(rehomed.http.credentialId, undefined);
    assert.equal("credentialId" in rehomed.http, false);
  });
});

describe(
  "copyWorkspaceSetup",
  { skip: testDatabaseUrl === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;
    const userId = "user-workspace-copy-test";

    before(async () => {
      process.env.CREDENTIAL_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
      const prepared = await prepareTestDatabase("web");
      assert.ok(prepared);
      db = prepared;
    });

    after(async () => {
      await closeDb();
    });

    async function createWorkspace(): Promise<string> {
      const organizationId = randomUUID();
      const slug = `copy-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Copy", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Copy", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      return workspace.id;
    }

    async function copy(from: string, to: string, options: WorkspaceCopyOptions) {
      const result = await db.transaction((tx) =>
        copyWorkspaceSetup(tx, { fromWorkspaceId: from, toWorkspaceId: to, userId, options }),
      );
      assert.ok(result.ok);
      return result.value;
    }

    it("copies provider connections as independent, freshly encrypted rows", async () => {
      const from = await createWorkspace();
      const to = await createWorkspace();
      const stored = await putCredential({
        workspaceId: from,
        provider: "openai",
        kind: "llm",
        fields: { apiKey: "sk-original-key-1234" },
        hintField: "apiKey",
      });
      assert.ok(stored.ok);
      await db
        .update(schema.providerCredential)
        .set({ verifiedAt: new Date() })
        .where(eq(schema.providerCredential.id, stored.value.id));

      const summary = await copy(from, to, { includeAgents: false, includeKnowledgeBases: false });

      assert.equal(summary.credentials, 1);
      assert.deepEqual(summary.unreadableProviders, []);
      const [sourceRow, copiedRow] = await Promise.all(
        [from, to].map(async (workspaceId) => {
          const [row] = await db
            .select()
            .from(schema.providerCredential)
            .where(eq(schema.providerCredential.workspaceId, workspaceId));
          assert.ok(row);
          return row;
        }),
      );
      assert.ok(sourceRow && copiedRow);
      // Its own data key, so the two rows share no key material.
      assert.notEqual(copiedRow.wrappedDataKey, sourceRow.wrappedDataKey);
      assert.notEqual(copiedRow.ciphertext, sourceRow.ciphertext);
      assert.equal(copiedRow.displayHint, sourceRow.displayHint);
      assert.equal(copiedRow.verifiedAt, null);
      const decrypted = decryptCredential(copiedRow);
      assert.ok(decrypted.ok);
      assert.deepEqual(decrypted.value, { apiKey: "sk-original-key-1234" });

      // Changing the key in the new workspace leaves the old one's alone.
      await putCredential({
        workspaceId: to,
        provider: "openai",
        kind: "llm",
        fields: { apiKey: "sk-replaced-key-5678" },
      });
      const original = await getCredential({ workspaceId: from, provider: "openai" });
      assert.ok(original.ok);
      assert.deepEqual(original.value, { apiKey: "sk-original-key-1234" });
    });

    it("copies nothing but connections when agents and knowledge bases are left out", async () => {
      const from = await createWorkspace();
      const to = await createWorkspace();
      await db.insert(schema.agent).values({ workspaceId: from, name: "Receptionist" });
      await db.insert(schema.knowledgeBase).values({ workspaceId: from, name: "Policies" });

      const summary = await copy(from, to, { includeAgents: false, includeKnowledgeBases: false });

      assert.equal(summary.agents, 0);
      assert.equal(summary.knowledgeBases, 0);
      const agents = await db.select().from(schema.agent).where(eq(schema.agent.workspaceId, to));
      const bases = await db
        .select()
        .from(schema.knowledgeBase)
        .where(eq(schema.knowledgeBase.workspaceId, to));
      assert.equal(agents.length, 0);
      assert.equal(bases.length, 0);
    });

    it("copies agents and knowledge bases with their references pointed at the copies", async () => {
      const from = await createWorkspace();
      const to = await createWorkspace();

      const [base] = await db
        .insert(schema.knowledgeBase)
        .values({ workspaceId: from, name: "Policies", status: "ready" })
        .returning({ id: schema.knowledgeBase.id });
      assert.ok(base);
      const [indexed, waiting] = await db
        .insert(schema.knowledgeSource)
        .values([
          {
            knowledgeBaseId: base.id,
            kind: "url",
            origin: "https://example.com/a",
            status: "ready",
            chunkCount: 2,
          },
          { knowledgeBaseId: base.id, kind: "url", origin: "https://example.com/b" },
        ])
        .returning({ id: schema.knowledgeSource.id });
      assert.ok(indexed && waiting);
      await db.insert(schema.knowledgeChunk).values([
        {
          knowledgeBaseId: base.id,
          sourceId: indexed.id,
          ordinal: 0,
          content: "Refunds take five days.",
          embedding: vector(0.5),
        },
        {
          knowledgeBaseId: base.id,
          sourceId: indexed.id,
          ordinal: 1,
          content: "Returns need a receipt.",
          embedding: vector(0.25),
        },
      ]);

      const toolId = randomUUID();
      await db.insert(schema.tool).values({
        id: toolId,
        workspaceId: from,
        name: "look_up_order",
        description: "Looks up an order by number.",
        kind: "http",
        definition: httpTool({ id: toolId, workspaceId: from }),
      });

      const [live] = await db
        .insert(schema.agent)
        .values({ workspaceId: from, name: "Receptionist", currentVersion: 2 })
        .returning({ id: schema.agent.id });
      assert.ok(live);
      const liveConfig: AgentConfig = {
        ...defaultAgentConfig,
        knowledgeBaseIds: [base.id],
        toolIds: [toolId],
      };
      await db.insert(schema.agentVersion).values([
        {
          agentId: live.id,
          workspaceId: from,
          version: 1,
          config: defaultAgentConfig,
          systemPrompt: "Old prompt.",
        },
        {
          agentId: live.id,
          workspaceId: from,
          version: 2,
          config: liveConfig,
          systemPrompt: "Live.",
        },
      ]);
      await db.insert(schema.agent).values([
        { workspaceId: from, name: "Draft" },
        { workspaceId: from, name: "Retired", archivedAt: new Date() },
      ]);

      const summary = await copy(from, to, { includeAgents: true, includeKnowledgeBases: true });

      assert.equal(summary.knowledgeBases, 1);
      assert.equal(summary.reindexingSources, 1);
      assert.equal(summary.agents, 2);
      assert.equal(summary.tools, 1);

      // The knowledge base: its indexed source comes with its passages, the waiting one
      // is queued again, and the base waits for it.
      const [copiedBase] = await db
        .select()
        .from(schema.knowledgeBase)
        .where(eq(schema.knowledgeBase.workspaceId, to));
      assert.ok(copiedBase);
      assert.notEqual(copiedBase.id, base.id);
      assert.equal(copiedBase.status, "pending");
      const copiedSources = await db
        .select()
        .from(schema.knowledgeSource)
        .where(eq(schema.knowledgeSource.knowledgeBaseId, copiedBase.id))
        .orderBy(asc(schema.knowledgeSource.origin));
      assert.deepEqual(
        copiedSources.map((source) => [source.origin, source.status, source.chunkCount]),
        [
          ["https://example.com/a", "ready", 2],
          ["https://example.com/b", "pending", 0],
        ],
      );
      const copiedChunks = await db
        .select()
        .from(schema.knowledgeChunk)
        .where(eq(schema.knowledgeChunk.knowledgeBaseId, copiedBase.id))
        .orderBy(asc(schema.knowledgeChunk.ordinal));
      assert.deepEqual(
        copiedChunks.map((chunk) => [chunk.content, chunk.embedding[0], chunk.sourceId]),
        [
          ["Refunds take five days.", 0.5, copiedSources[0]?.id],
          ["Returns need a receipt.", 0.25, copiedSources[0]?.id],
        ],
      );
      const jobs = await db
        .select({ payload: schema.job.payload })
        .from(schema.job)
        .where(
          and(
            eq(schema.job.kind, "knowledge.ingest"),
            eq(schema.job.idempotencyKey, knowledgeIngestKey(copiedSources[1]?.id ?? "")),
          ),
        );
      assert.equal(jobs.length, 1);

      // The agents: live config as version 1 pointing at the copies, the draft still a
      // draft, the archived one left behind.
      const copiedAgents = await db
        .select()
        .from(schema.agent)
        .where(eq(schema.agent.workspaceId, to))
        .orderBy(asc(schema.agent.name));
      assert.deepEqual(
        copiedAgents.map((agent) => [agent.name, agent.currentVersion, agent.createdBy]),
        [
          ["Draft", null, userId],
          ["Receptionist", 1, userId],
        ],
      );
      const receptionist = copiedAgents[1];
      assert.ok(receptionist);
      const versions = await db
        .select()
        .from(schema.agentVersion)
        .where(eq(schema.agentVersion.agentId, receptionist.id));
      assert.equal(versions.length, 1);
      const [version] = versions;
      assert.ok(version);
      assert.equal(version.workspaceId, to);
      assert.equal(version.systemPrompt, "Live.");

      const [copiedTool] = await db
        .select()
        .from(schema.tool)
        .where(eq(schema.tool.workspaceId, to));
      assert.ok(copiedTool);
      assert.deepEqual(version.config.knowledgeBaseIds, [copiedBase.id]);
      assert.deepEqual(version.config.toolIds, [copiedTool.id]);
      assert.equal(copiedTool.definition.id, copiedTool.id);
      assert.equal(copiedTool.definition.workspaceId, to);

      // The source workspace is untouched.
      const sourceVersions = await db
        .select({ config: schema.agentVersion.config })
        .from(schema.agentVersion)
        .where(and(eq(schema.agentVersion.agentId, live.id), eq(schema.agentVersion.version, 2)));
      assert.deepEqual(sourceVersions[0]?.config.knowledgeBaseIds, [base.id]);
    });

    it("drops knowledge bases from copied agents when knowledge bases are left out", async () => {
      const from = await createWorkspace();
      const to = await createWorkspace();
      const [base] = await db
        .insert(schema.knowledgeBase)
        .values({ workspaceId: from, name: "Policies" })
        .returning({ id: schema.knowledgeBase.id });
      assert.ok(base);
      const [agent] = await db
        .insert(schema.agent)
        .values({ workspaceId: from, name: "Receptionist", currentVersion: 1 })
        .returning({ id: schema.agent.id });
      assert.ok(agent);
      await db.insert(schema.agentVersion).values({
        agentId: agent.id,
        workspaceId: from,
        version: 1,
        config: { ...defaultAgentConfig, knowledgeBaseIds: [base.id] },
      });

      await copy(from, to, { includeAgents: true, includeKnowledgeBases: false });

      const [version] = await db
        .select({ config: schema.agentVersion.config })
        .from(schema.agentVersion)
        .where(eq(schema.agentVersion.workspaceId, to));
      assert.ok(version);
      assert.deepEqual(version.config.knowledgeBaseIds, []);
    });
  },
);
