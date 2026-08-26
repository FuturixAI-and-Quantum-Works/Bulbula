/**
 * Exercises the credential store against a real database.
 *
 * The unit tests cover the cryptography with no database involved, which leaves
 * the two functions that matter most in production untested: `putCredential`'s
 * upsert and `getCredential`'s workspace scoping. Both are the kind of thing that
 * typechecks perfectly and is wrong — an upsert targeting the wrong constraint
 * inserts a duplicate, and a `where` clause missing its workspace filter hands one
 * customer's Twilio credentials to another.
 *
 * Run against a scratch database. Cleans up after itself, and refuses to run
 * against anything that does not look like a local dev database.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

// The app loads .env through Next; a standalone script has to do it itself. This
// lives inside `packages/db` rather than the repo root because a root script
// cannot resolve a workspace package.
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

const { getDb, closeDb, schema, putCredential, getCredential } = await import("@voxai/db");
const { eq } = await import("drizzle-orm");

const db = getDb();
let failures = 0;

function check(label, condition) {
  console.log(`${condition ? "ok  " : "FAIL"}  ${label}`);
  if (!condition) failures += 1;
}

// Two workspaces, because the whole point is proving one cannot read the other's.
const slugA = `smoke-a-${randomUUID().slice(0, 8)}`;
const slugB = `smoke-b-${randomUUID().slice(0, 8)}`;

const [orgA] = await db
  .insert(schema.organization)
  .values({ id: randomUUID(), name: "Smoke A", slug: slugA, createdAt: new Date() })
  .returning({ id: schema.organization.id });
const [orgB] = await db
  .insert(schema.organization)
  .values({ id: randomUUID(), name: "Smoke B", slug: slugB, createdAt: new Date() })
  .returning({ id: schema.organization.id });

const [workspaceA] = await db
  .insert(schema.workspace)
  .values({ organizationId: orgA.id, name: "Smoke A", slug: slugA })
  .returning({ id: schema.workspace.id });
const [workspaceB] = await db
  .insert(schema.workspace)
  .values({ organizationId: orgB.id, name: "Smoke B", slug: slugB })
  .returning({ id: schema.workspace.id });

try {
  // --- store and read back -------------------------------------------------
  const secret = "AC-live-secret-token-value";
  const stored = await putCredential({
    workspaceId: workspaceA.id,
    provider: "twilio",
    kind: "telephony",
    fields: { accountSid: "AC123", authToken: secret },
    hintField: "authToken",
  });
  check("putCredential succeeds", stored.ok);

  const read = await getCredential({ workspaceId: workspaceA.id, provider: "twilio" });
  check("getCredential returns the plaintext", read.ok && read.value.authToken === secret);

  // --- the database really holds ciphertext --------------------------------
  const rows = await db
    .select({
      ciphertext: schema.providerCredential.ciphertext,
      displayHint: schema.providerCredential.displayHint,
      verifiedAt: schema.providerCredential.verifiedAt,
    })
    .from(schema.providerCredential)
    .where(eq(schema.providerCredential.workspaceId, workspaceA.id));

  check("exactly one row stored", rows.length === 1);
  check("stored column is not the plaintext", !rows[0].ciphertext.includes(secret));
  check("display hint masks the secret", rows[0].displayHint === "••••alue");
  check("a new credential starts unverified", rows[0].verifiedAt === null);

  // --- upsert, not duplicate ----------------------------------------------
  // The unique index is on (workspace, provider). A second write for the same
  // provider must replace rather than insert, or the engine has two credentials
  // and no way to choose.
  const replaced = await putCredential({
    workspaceId: workspaceA.id,
    provider: "twilio",
    kind: "telephony",
    fields: { accountSid: "AC999", authToken: "rotated-token" },
    hintField: "authToken",
  });
  check("second write succeeds", replaced.ok);

  const afterReplace = await db
    .select({ id: schema.providerCredential.id })
    .from(schema.providerCredential)
    .where(eq(schema.providerCredential.workspaceId, workspaceA.id));
  check("still exactly one row after rewrite", afterReplace.length === 1);

  const rotated = await getCredential({ workspaceId: workspaceA.id, provider: "twilio" });
  check("read returns the rotated value", rotated.ok && rotated.value.authToken === "rotated-token");

  // --- workspace isolation, the one that matters --------------------------
  const crossTenant = await getCredential({ workspaceId: workspaceB.id, provider: "twilio" });
  check(
    "another workspace cannot read it",
    !crossTenant.ok && crossTenant.error.code === "credential_missing",
  );

  // --- absent credential --------------------------------------------------
  const absent = await getCredential({ workspaceId: workspaceA.id, provider: "elevenlabs" });
  check(
    "a missing credential reports credential_missing",
    !absent.ok && absent.error.code === "credential_missing",
  );

  // --- cascade ------------------------------------------------------------
  // A deleted workspace's credentials must not outlive it: a stranded encrypted
  // secret is a liability rather than an orphaned record.
  await db.delete(schema.workspace).where(eq(schema.workspace.id, workspaceA.id));
  const orphaned = await db
    .select({ id: schema.providerCredential.id })
    .from(schema.providerCredential)
    .where(eq(schema.providerCredential.workspaceId, workspaceA.id));
  check("deleting a workspace deletes its credentials", orphaned.length === 0);
} finally {
  // Both organizations, which cascades the surviving workspace.
  await db.delete(schema.organization).where(eq(schema.organization.id, orgA.id));
  await db.delete(schema.organization).where(eq(schema.organization.id, orgB.id));
  await closeDb();
}

console.log(failures === 0 ? "\nsmoke:credentials ok" : `\n${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
