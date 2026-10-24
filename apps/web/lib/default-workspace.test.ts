import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { eq, inArray } from "drizzle-orm";
import { findDefaultWorkspace, restoreDefaultWorkspace } from "./default-workspace";

/**
 * Choosing a workspace for a session that has none selected, against a real database.
 *
 * This is what stops a returning user who signs in again from being sent to
 * onboarding to make a duplicate workspace, so the two paths that matter are a
 * returning user (lands in their workspace, nothing new is created) and a brand new
 * one (nothing to pick, so onboarding). Every test makes its own users and
 * workspaces, because other web test files share this database. Skipped locally when
 * `TEST_DATABASE_URL` is unset; CI fails rather than skipping.
 */

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

describe(
  "default workspace",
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

    async function createUser(): Promise<string> {
      const id = randomUUID();
      await db.insert(schema.user).values({ id, name: "Returning", email: `${id}@example.com` });
      return id;
    }

    /** An organization, the user's membership of it, and optionally its workspace row. */
    async function createWorkspace(
      userId: string,
      options: { createdAt: Date; hasWorkspaceRow?: boolean },
    ): Promise<string> {
      const organizationId = randomUUID();
      const slug = `default-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Default", slug, createdAt: options.createdAt });
      await db.insert(schema.member).values({
        id: randomUUID(),
        organizationId,
        userId,
        role: "owner",
        createdAt: options.createdAt,
      });
      if (options.hasWorkspaceRow !== false) {
        await db
          .insert(schema.workspace)
          .values({ organizationId, name: "Default", slug, createdAt: options.createdAt });
      }
      return organizationId;
    }

    async function createSession(
      userId: string,
      options: { activeOrganizationId?: string; updatedAt?: Date } = {},
    ): Promise<string> {
      const id = randomUUID();
      const updatedAt = options.updatedAt ?? new Date();
      await db.insert(schema.session).values({
        id,
        token: randomUUID(),
        userId,
        expiresAt: new Date(updatedAt.getTime() + 60 * 60 * 1000),
        updatedAt,
        activeOrganizationId: options.activeOrganizationId ?? null,
      });
      return id;
    }

    async function activeOrganizationOf(sessionId: string): Promise<string | null> {
      const [row] = await db
        .select({ activeOrganizationId: schema.session.activeOrganizationId })
        .from(schema.session)
        .where(eq(schema.session.id, sessionId));
      assert.ok(row);
      return row.activeOrganizationId;
    }

    async function workspaceRowCount(userId: string): Promise<number> {
      const rows = await db
        .select({ organizationId: schema.member.organizationId })
        .from(schema.member)
        .where(eq(schema.member.userId, userId));
      const organizationIds = rows.map((row) => row.organizationId);
      const workspaces =
        organizationIds.length === 0
          ? []
          : await db
              .select({ id: schema.workspace.id })
              .from(schema.workspace)
              .where(inArray(schema.workspace.organizationId, organizationIds));
      return rows.length + workspaces.length;
    }

    it("puts a returning user's new session back in their workspace without creating one", async () => {
      const userId = await createUser();
      const organizationId = await createWorkspace(userId, { createdAt: new Date("2026-10-14") });
      const rowsBefore = await workspaceRowCount(userId);

      // A fresh sign-in: Better Auth writes the session with no organization selected.
      const sessionId = await createSession(userId);

      const restored = await restoreDefaultWorkspace(db, { id: sessionId, userId });

      assert.equal(restored, organizationId);
      assert.equal(await activeOrganizationOf(sessionId), organizationId);
      assert.equal(await workspaceRowCount(userId), rowsBefore);
    });

    it("leaves a brand new user with nothing selected, so they reach onboarding", async () => {
      const userId = await createUser();
      const sessionId = await createSession(userId);

      assert.equal(await findDefaultWorkspace(db, userId), null);
      assert.equal(await restoreDefaultWorkspace(db, { id: sessionId, userId }), null);
      assert.equal(await activeOrganizationOf(sessionId), null);
    });

    it("prefers the workspace used last over the newest one", async () => {
      const userId = await createUser();
      const older = await createWorkspace(userId, { createdAt: new Date("2026-10-01") });
      const newer = await createWorkspace(userId, { createdAt: new Date("2026-10-20") });
      await createSession(userId, {
        activeOrganizationId: newer,
        updatedAt: new Date("2026-10-21"),
      });
      await createSession(userId, {
        activeOrganizationId: older,
        updatedAt: new Date("2026-10-23"),
      });

      const chosen = await findDefaultWorkspace(db, userId);

      assert.equal(chosen?.organizationId, older);
    });

    it("falls back to the newest workspace when none has been used", async () => {
      const userId = await createUser();
      await createWorkspace(userId, { createdAt: new Date("2026-10-01") });
      const newer = await createWorkspace(userId, { createdAt: new Date("2026-10-20") });

      const chosen = await findDefaultWorkspace(db, userId);

      assert.equal(chosen?.organizationId, newer);
    });

    it("skips an organization whose onboarding was interrupted before its workspace row", async () => {
      const userId = await createUser();
      await createWorkspace(userId, {
        createdAt: new Date("2026-10-20"),
        hasWorkspaceRow: false,
      });

      assert.equal(await findDefaultWorkspace(db, userId), null);
    });

    it("never picks a workspace the user is not a member of", async () => {
      const owner = await createUser();
      await createWorkspace(owner, { createdAt: new Date("2026-10-20") });
      const stranger = await createUser();

      assert.equal(await findDefaultWorkspace(db, stranger), null);
    });
  },
);
