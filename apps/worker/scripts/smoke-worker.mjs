/**
 * Exercises the worker's database paths against a real Postgres.
 *
 * The unit tests cover the pure logic — calling windows, retry eligibility, chunking,
 * queue semantics — with no database involved. That leaves the parts most likely to be
 * wrong in a way that typechecks perfectly:
 *
 * - **The contact claim.** A conditional `UPDATE ... WHERE status = 'pending'` with
 *   `SKIP LOCKED`, which is the sole arbiter of the "did two workers both dial this
 *   person" race. Nothing but a real database can decide it.
 * - **Progress aggregation**, where a `GROUP BY` over the wrong column produces
 *   plausible numbers.
 * - **The usage rollup upsert**, whose `ON CONFLICT` target must actually fire.
 * - **Workspace scoping**, where a missing `where` clause hands one customer another's
 *   calls and is invisible until it matters.
 * - **The capped sweep**, whose `ctid` subselect bound has no unit-test equivalent.
 *
 * Run against a scratch database. Cleans up after itself, and refuses to run against
 * anything that does not look local. Follows the shape of
 * `packages/db/scripts/smoke-credentials.mjs`, including loading `.env` by hand, since a
 * standalone script has no Next to do it.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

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
const { eq, and, sql } = await import("drizzle-orm");
const { claimContacts, releaseContact, finishContact, hasDueContacts, reconcileStalledContacts } =
  await import("../src/campaign/contacts.ts");
const { readCampaignProgress, completeCampaignIfFinished } =
  await import("../src/campaign/progress.ts");
const { sweepExpired } = await import("../src/scheduling/sweep.ts");
const { createUsageRollupHandler, utcDay } = await import("../src/jobs/usage-rollup.ts");
const { createLogger } = await import("../src/observability/logger.ts");

const db = getDb();
const logger = createLogger("error");
let failures = 0;

function check(label, condition) {
  console.log(`${condition ? "ok  " : "FAIL"}  ${label}`);
  if (!condition) failures += 1;
}

// Two workspaces, because the point of half these checks is that one cannot see the
// other's rows.
const suffix = randomUUID().slice(0, 8);
const orgIdA = randomUUID();
const orgIdB = randomUUID();

await db.insert(schema.organization).values([
  { id: orgIdA, name: "Smoke A", slug: `worker-a-${suffix}`, createdAt: new Date() },
  { id: orgIdB, name: "Smoke B", slug: `worker-b-${suffix}`, createdAt: new Date() },
]);

const [workspaceA] = await db
  .insert(schema.workspace)
  .values({ organizationId: orgIdA, name: "Smoke A", slug: `worker-a-${suffix}` })
  .returning({ id: schema.workspace.id });
const [workspaceB] = await db
  .insert(schema.workspace)
  .values({ organizationId: orgIdB, name: "Smoke B", slug: `worker-b-${suffix}` })
  .returning({ id: schema.workspace.id });

try {
  // --- fixtures ------------------------------------------------------------
  const [agentA] = await db
    .insert(schema.agent)
    .values({ workspaceId: workspaceA.id, name: `Agent ${suffix}`, currentVersion: 1 })
    .returning({ id: schema.agent.id });

  await db.insert(schema.agentVersion).values({
    agentId: agentA.id,
    workspaceId: workspaceA.id,
    version: 1,
    systemPrompt: "You are a test agent.",
    config: {
      transcriber: { provider: "deepgram", model: "nova-3" },
      llm: { provider: "openai", model: "gpt-4.1-mini" },
      synthesizer: { provider: "elevenlabs", model: "eleven_turbo_v2_5", voiceId: "v" },
      conversation: {},
      telephonyProvider: "twilio",
      guardrails: { callStartHour: 9, callEndHour: 21, fallbackTimezone: "UTC", enabled: true },
    },
  });

  const [campaignA] = await db
    .insert(schema.campaign)
    .values({
      workspaceId: workspaceA.id,
      agentId: agentA.id,
      name: `Campaign ${suffix}`,
      status: "running",
      concurrency: 10,
      retryConfig: { maxRetries: 2, retryOn: ["no_answer", "busy"], intervalsMinutes: [45, 240] },
    })
    .returning({ id: schema.campaign.id });

  const contacts = await db
    .insert(schema.campaignContact)
    .values(
      Array.from({ length: 6 }, (_unused, index) => ({
        campaignId: campaignA.id,
        toNumber: `+1415555${String(1000 + index)}`,
        variables: { name: `Person ${index}`, timezone: "Asia/Kolkata" },
        status: "pending",
      })),
    )
    .returning({ id: schema.campaignContact.id });

  check("six contacts inserted", contacts.length === 6);

  // --- the claim, which is where the race is decided ------------------------
  const now = new Date();

  const firstClaim = await claimContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    limit: 4,
    now,
  });
  check("claim returns up to its limit", firstClaim.length === 4);
  check(
    "claiming increments the attempt counter in the same statement",
    firstClaim.every((contact) => contact.attempts === 1),
  );
  check(
    "claim carries the contact's variables through",
    firstClaim.every((contact) => contact.variables.timezone === "Asia/Kolkata"),
  );

  // A second claim must not hand back the same rows: they are no longer `pending`. This
  // is the property that stops two workers dialling one person.
  const secondClaim = await claimContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    limit: 4,
    now,
  });
  const overlap = secondClaim.filter((contact) =>
    firstClaim.some((claimed) => claimed.id === contact.id),
  );
  check("a second claim never returns an already-claimed contact", overlap.length === 0);
  check("the second claim takes only what is left", secondClaim.length === 2);

  const thirdClaim = await claimContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    limit: 4,
    now,
  });
  check("a third claim finds nothing", thirdClaim.length === 0);

  // --- workspace scoping ----------------------------------------------------
  // The same campaign id, asked for by the wrong tenant.
  await db
    .update(schema.campaignContact)
    .set({ status: "pending" })
    .where(eq(schema.campaignContact.campaignId, campaignA.id));

  const crossTenant = await claimContacts({
    workspaceId: workspaceB.id,
    campaignId: campaignA.id,
    limit: 10,
    now,
  });
  check("another workspace cannot claim this campaign's contacts", crossTenant.length === 0);

  const crossTenantDue = await hasDueContacts({
    workspaceId: workspaceB.id,
    campaignId: campaignA.id,
    now,
  });
  check("another workspace sees no due contacts", crossTenantDue === false);
  check(
    "the owning workspace does see due contacts",
    (await hasDueContacts({ workspaceId: workspaceA.id, campaignId: campaignA.id, now })) === true,
  );

  // --- release refunds an unspent attempt ----------------------------------
  const [oneContact] = await claimContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    limit: 1,
    now,
  });
  const attemptsAfterClaim = oneContact.attempts;

  await releaseContact({
    contactId: oneContact.id,
    campaignId: campaignA.id,
    nextAttemptAt: null,
    attemptSpent: false,
  });

  const [afterRelease] = await db
    .select({ attempts: schema.campaignContact.attempts, status: schema.campaignContact.status })
    .from(schema.campaignContact)
    .where(eq(schema.campaignContact.id, oneContact.id));

  check(
    "releasing an unspent attempt refunds it",
    afterRelease.attempts === attemptsAfterClaim - 1,
  );
  check("releasing returns the contact to pending", afterRelease.status === "pending");

  // --- reconciliation must not redial a contact whose call was placed -------
  // The dangerous case: a contact stuck in `dialing` at attempt N whose call *was* placed
  // but whose worker died before writing `lastCallId`. Reverting it to `pending` would let
  // the next claim take it as attempt N+1, computing a different idempotency key, which the
  // engine would accept as a new call.
  const [stalled] = await claimContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    limit: 1,
    now,
  });

  const { campaignCallKey } = await import("../src/idempotency.ts");
  const placedKey = campaignCallKey({
    campaignId: campaignA.id,
    contactId: stalled.id,
    attemptNumber: stalled.attempts,
  });

  await db.insert(schema.call).values({
    workspaceId: workspaceA.id,
    agentId: agentA.id,
    agentVersion: 1,
    batchId: campaignA.id,
    direction: "outbound",
    status: "completed",
    telephonyProvider: "twilio",
    toNumber: stalled.toNumber,
    durationSec: 60,
    idempotencyKey: placedKey,
    endedAt: new Date(),
    costTelephonyMicros: 1_500,
    costPlatformMicros: 500,
  });

  // Age the contact past the stall threshold.
  await db
    .update(schema.campaignContact)
    .set({ updatedAt: new Date(Date.now() - 45 * 60_000) })
    .where(eq(schema.campaignContact.id, stalled.id));

  const reconciled = await reconcileStalledContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    now: new Date(),
  });

  const [afterReconcile] = await db
    .select({ status: schema.campaignContact.status, attempts: schema.campaignContact.attempts })
    .from(schema.campaignContact)
    .where(eq(schema.campaignContact.id, stalled.id));

  check("reconciliation advanced the contact rather than requeueing it", reconciled.advanced === 1);
  check("a contact whose call completed is marked done", afterReconcile.status === "done");
  check(
    "reconciliation did not refund the attempt of a placed call",
    afterReconcile.attempts === stalled.attempts,
  );

  // The other branch: stalled with no call placed, which is the only case where refunding
  // the attempt is safe.
  const [neverPlaced] = await claimContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    limit: 1,
    now,
  });
  await db
    .update(schema.campaignContact)
    .set({ updatedAt: new Date(Date.now() - 45 * 60_000) })
    .where(eq(schema.campaignContact.id, neverPlaced.id));

  const reconciledAgain = await reconcileStalledContacts({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
    now: new Date(),
  });
  const [afterRequeue] = await db
    .select({ status: schema.campaignContact.status, attempts: schema.campaignContact.attempts })
    .from(schema.campaignContact)
    .where(eq(schema.campaignContact.id, neverPlaced.id));

  check("a contact with no placed call is requeued", reconciledAgain.requeued === 1);
  check("the requeued contact is pending again", afterRequeue.status === "pending");
  check(
    "the requeued contact had its unused attempt refunded",
    afterRequeue.attempts === neverPlaced.attempts - 1,
  );

  // --- progress -------------------------------------------------------------
  const progress = await readCampaignProgress({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
  });
  check("progress counts every contact", progress.total === 6);
  check("progress reflects the completed contact", progress.done === 1);
  check(
    "progress sums cost as an exact integer of micro-dollars",
    progress.spentMicros === 2_000 && Number.isInteger(progress.spentMicros),
  );
  check("connect rate is a ratio of answered to attempted", progress.connectRate === 1);

  const crossTenantProgress = await readCampaignProgress({
    workspaceId: workspaceB.id,
    campaignId: campaignA.id,
  });
  check(
    "another workspace reads zeros rather than these numbers",
    crossTenantProgress.total === 0 && crossTenantProgress.spentMicros === 0,
  );

  // --- completion is conditional -------------------------------------------
  const notYet = await completeCampaignIfFinished({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
  });
  check("a campaign with pending contacts is not completed", notYet === false);

  for (const contact of await db
    .select({ id: schema.campaignContact.id })
    .from(schema.campaignContact)
    .where(eq(schema.campaignContact.campaignId, campaignA.id))) {
    await finishContact({ contactId: contact.id, campaignId: campaignA.id, status: "done" });
  }

  const completed = await completeCampaignIfFinished({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
  });
  check("a campaign with nothing left is completed", completed === true);

  const secondCompletion = await completeCampaignIfFinished({
    workspaceId: workspaceA.id,
    campaignId: campaignA.id,
  });
  check("completing twice is a no-op, not a second write", secondCompletion === false);

  // --- usage rollup --------------------------------------------------------
  // Run twice. The whole design of this job is that it recomputes rather than
  // accumulates, so a second run must leave the same numbers rather than doubling them.
  const rollup = createUsageRollupHandler({ logger });
  const day = utcDay(new Date());
  const deliver = (attempt) => ({
    id: "smoke",
    job: { kind: "usage.rollup", payload: { day, workspaceId: workspaceA.id } },
    attempt,
    maxAttempts: 3,
  });

  const firstRollup = await rollup(deliver(1));
  check("the rollup completes", firstRollup.status === "completed");

  const afterFirst = await db
    .select({
      agentId: schema.dailyUsage.agentId,
      callCount: schema.dailyUsage.callCount,
      answered: schema.dailyUsage.answeredCount,
      cost: schema.dailyUsage.totalCostMicros,
      duration: schema.dailyUsage.totalDurationSec,
    })
    .from(schema.dailyUsage)
    .where(eq(schema.dailyUsage.workspaceId, workspaceA.id));

  check("the rollup wrote one row per agent", afterFirst.length === 1);
  check("the row is attributed to an agent, never a null total", afterFirst[0]?.agentId !== null);
  check("the rollup counted the call", afterFirst[0]?.callCount === 1);
  check("the rollup counted it as answered", afterFirst[0]?.answered === 1);
  check("the rollup summed cost exactly", afterFirst[0]?.cost === 2_000);
  check("the rollup summed duration", afterFirst[0]?.duration === 60);

  await rollup(deliver(2));
  await rollup(deliver(3));

  const afterThird = await db
    .select({ callCount: schema.dailyUsage.callCount, cost: schema.dailyUsage.totalCostMicros })
    .from(schema.dailyUsage)
    .where(eq(schema.dailyUsage.workspaceId, workspaceA.id));

  check("running the rollup three times still leaves one row", afterThird.length === 1);
  check("the count did not accumulate across runs", afterThird[0]?.callCount === 1);
  check("the cost did not accumulate across runs", afterThird[0]?.cost === 2_000);

  // --- the sweep -----------------------------------------------------------
  const [userRow] = await db
    .insert(schema.user)
    .values({
      id: `smoke-user-${suffix}`,
      name: "Smoke",
      email: `smoke-${suffix}@example.test`,
      emailVerified: false,
      updatedAt: new Date(),
    })
    .returning({ id: schema.user.id });

  await db.insert(schema.session).values([
    {
      id: `smoke-expired-${suffix}`,
      token: `tok-expired-${suffix}`,
      expiresAt: new Date(Date.now() - 86_400_000),
      updatedAt: new Date(),
      userId: userRow.id,
    },
    {
      id: `smoke-live-${suffix}`,
      token: `tok-live-${suffix}`,
      expiresAt: new Date(Date.now() + 86_400_000),
      updatedAt: new Date(),
      userId: userRow.id,
    },
  ]);

  await db.insert(schema.verification).values({
    id: `smoke-verify-${suffix}`,
    identifier: `smoke-${suffix}`,
    value: "token-value",
    expiresAt: new Date(Date.now() - 3_600_000),
    updatedAt: new Date(),
  });

  const swept = await sweepExpired({ logger, now: new Date() });
  check("the sweep deleted the expired session", swept.sessions >= 1);
  check("the sweep deleted the expired verification", swept.verifications >= 1);

  const survivors = await db
    .select({ id: schema.session.id })
    .from(schema.session)
    .where(eq(schema.session.id, `smoke-live-${suffix}`));
  check("the sweep left the unexpired session alone", survivors.length === 1);

  const secondSweep = await sweepExpired({ logger, now: new Date() });
  check(
    "a second sweep finds nothing, so it is idempotent",
    secondSweep.sessions === 0 && secondSweep.verifications === 0,
  );
  check("a sweep well under its cap does not report saturation", secondSweep.saturated === false);

  // --- the recording reconciler -------------------------------------------
  const { findRecordingsToFetch } = await import("../src/jobs/recording-fetch.ts");

  await db.insert(schema.call).values({
    workspaceId: workspaceA.id,
    agentId: agentA.id,
    agentVersion: 1,
    direction: "outbound",
    status: "completed",
    telephonyProvider: "twilio",
    toNumber: "+14155559999",
    recordingUrl: "https://carrier.example/recordings/pending.mp3",
    endedAt: new Date(),
  });

  const pendingRecordings = await findRecordingsToFetch({ limit: 50 });
  const mine = pendingRecordings.filter((row) => row.workspaceId === workspaceA.id);
  check("a call with a recording and no stored copy is found", mine.length === 1);
  check(
    "the reconciler carries the workspace so the job can scope itself",
    mine[0]?.workspaceId === workspaceA.id,
  );

  // Once stored, it must drop out — this is the job's idempotency marker.
  await db
    .update(schema.call)
    .set({ recordingStorageKey: `recordings/${workspaceA.id}/x.mp3`, recordingBytes: 1024 })
    .where(
      and(
        eq(schema.call.workspaceId, workspaceA.id),
        eq(schema.call.recordingUrl, "https://carrier.example/recordings/pending.mp3"),
      ),
    );

  const afterStore = (await findRecordingsToFetch({ limit: 50 })).filter(
    (row) => row.workspaceId === workspaceA.id,
  );
  check("a stored recording is no longer outstanding", afterStore.length === 0);

  // --- the partial index actually serves the reconciler --------------------
  const plan = await db.execute(
    sql`explain select id from call where recording_url is not null and recording_storage_key is null and ended_at is not null order by ended_at limit 200`,
  );
  const planText = plan.rows.map((row) => Object.values(row).join(" ")).join("\n");
  check(
    "the recording reconciler uses its partial index rather than scanning every call",
    planText.includes("call_recording_pending_idx"),
  );
} finally {
  // Calls reference the agent with `onDelete: restrict`, so they go first; the rest
  // cascades from the organizations.
  await db.delete(schema.call).where(eq(schema.call.workspaceId, workspaceA.id));
  await db.delete(schema.organization).where(eq(schema.organization.id, orgIdA));
  await db.delete(schema.organization).where(eq(schema.organization.id, orgIdB));
  await db.delete(schema.user).where(eq(schema.user.id, `smoke-user-${suffix}`));
  await closeDb();
}

console.log(failures === 0 ? "\nsmoke:worker ok" : `\n${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
