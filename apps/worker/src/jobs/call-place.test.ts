import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
  appError,
  err,
  ok,
  scheduledCallIdempotencyKey,
  type EngineCallResponse,
  type Result,
} from "@voxai/core";
import { closeDb, schema, type Database } from "@voxai/db";
import { prepareTestDatabase } from "@voxai/db/testing";
import { eq } from "drizzle-orm";
import type { EngineClient, PlaceCallInput } from "../clients/engine-client";
import { createLogger } from "../observability/logger";
import type { DeliveredJob } from "../queue/types";
import { createCallPlaceHandler } from "./call-place";

/**
 * Dialling a scheduled call, against a real database and a fake engine.
 */

const now = new Date("2026-10-26T11:30:00Z");

function job(payload: { workspaceId: string; scheduledCallId: string }, attempt = 1): DeliveredJob {
  return { id: randomUUID(), job: { kind: "call.place", payload }, attempt, maxAttempts: 3 };
}

/** A fake engine that gives every request `answer`, and records what it was asked. */
function engineAnswering(answer: () => Result<EngineCallResponse>) {
  const requests: PlaceCallInput[] = [];
  const engine: EngineClient = {
    placeCall: async (input) => {
      requests.push(input);
      return answer();
    },
  };
  return { engine, requests };
}

describe(
  "the call.place handler",
  { skip: process.env.TEST_DATABASE_URL === undefined && "TEST_DATABASE_URL is not set" },
  () => {
    let db: Database;

    before(async () => {
      const prepared = await prepareTestDatabase("worker_place");
      assert.ok(prepared);
      db = prepared;
    });

    after(async () => {
      await closeDb();
    });

    /** A workspace, an agent, a call row the fake engine can claim to have made, and a due scheduled call. */
    async function seed(status: "pending" | "canceled" = "pending") {
      const organizationId = randomUUID();
      const slug = `place-${randomUUID().slice(0, 8)}`;
      await db
        .insert(schema.organization)
        .values({ id: organizationId, name: "Place", slug, createdAt: new Date() });
      const [workspace] = await db
        .insert(schema.workspace)
        .values({ organizationId, name: "Place", slug })
        .returning({ id: schema.workspace.id });
      assert.ok(workspace);
      const [agent] = await db
        .insert(schema.agent)
        .values({ workspaceId: workspace.id, name: "Caller", currentVersion: 1 })
        .returning({ id: schema.agent.id });
      assert.ok(agent);
      const [call] = await db
        .insert(schema.call)
        .values({
          workspaceId: workspace.id,
          agentId: agent.id,
          agentVersion: 1,
          direction: "outbound",
          status: "queued",
          telephonyProvider: "vobiz",
        })
        .returning({ id: schema.call.id });
      assert.ok(call);
      const [scheduled] = await db
        .insert(schema.scheduledCall)
        .values({
          workspaceId: workspace.id,
          agentId: agent.id,
          toNumber: "+918766315644",
          variables: { name: "Ravi" },
          scheduledAt: now,
          status,
        })
        .returning({ id: schema.scheduledCall.id });
      assert.ok(scheduled);
      return { workspaceId: workspace.id, scheduledCallId: scheduled.id, callId: call.id };
    }

    async function statusOf(id: string) {
      const [row] = await db
        .select({
          status: schema.scheduledCall.status,
          callId: schema.scheduledCall.callId,
          error: schema.scheduledCall.errorMessage,
        })
        .from(schema.scheduledCall)
        .where(eq(schema.scheduledCall.id, id));
      assert.ok(row);
      return row;
    }

    it("dials a due call once, with its own idempotency key, and links the call", async () => {
      const seeded = await seed();
      const { engine, requests } = engineAnswering(() =>
        ok({ callId: seeded.callId, reused: false }),
      );
      const handler = createCallPlaceHandler({
        engine,
        logger: createLogger("error"),
        now: () => now,
      });

      assert.deepEqual(await handler(job(seeded)), { status: "completed" });
      assert.equal(requests.length, 1);
      assert.equal(
        requests[0]?.idempotencyKey,
        scheduledCallIdempotencyKey(seeded.scheduledCallId),
      );
      assert.equal(requests[0]?.toNumber, "+918766315644");
      assert.deepEqual(await statusOf(seeded.scheduledCallId), {
        status: "placed",
        callId: seeded.callId,
        error: null,
      });

      // A second delivery dials no one.
      assert.equal((await handler(job(seeded))).status, "skipped");
      assert.equal(requests.length, 1);
    });

    it("does not dial a cancelled call", async () => {
      const seeded = await seed("canceled");
      const { engine, requests } = engineAnswering(() =>
        ok({ callId: seeded.callId, reused: false }),
      );
      const handler = createCallPlaceHandler({
        engine,
        logger: createLogger("error"),
        now: () => now,
      });

      assert.equal((await handler(job(seeded))).status, "skipped");
      assert.equal(requests.length, 0);
    });

    it("records why a call could not be placed", async () => {
      const seeded = await seed();
      const { engine } = engineAnswering(() =>
        err(
          appError("invalid_input", "There is no vobiz number in this workspace to call from.", {
            retryable: false,
          }),
        ),
      );
      const handler = createCallPlaceHandler({
        engine,
        logger: createLogger("error"),
        now: () => now,
      });

      assert.equal((await handler(job(seeded))).status, "dead_letter");
      const row = await statusOf(seeded.scheduledCallId);
      assert.equal(row.status, "failed");
      assert.match(row.error ?? "", /no vobiz number/);
    });
  },
);
