import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { appError, err, ok, type Result } from "@voxai/core";
import { getDb, type DatabaseExecutor } from "./client";
import * as schema from "./schema";

/**
 * Provider credentials: envelope encryption, and the only code that stores or
 * reads one.
 *
 * ## The threat this defends against
 *
 * A workspace's provider keys are the most valuable thing in this database. With a
 * customer's Twilio credentials, an attacker places calls billed to them; with
 * their OpenAI key, they spend their money. So the database never sees a plaintext
 * key: it stores ciphertext, an IV, a GCM authentication tag, and a *wrapped* data
 * key, and none of those is useful without the master key, which lives only in the
 * process environment.
 *
 * The specific attack this stops is a database compromise — a leaked backup, a
 * stolen replica, an over-broad read grant. Those happen far more often than a
 * full application compromise, and they are exactly the case where encryption at
 * the application layer is worth its complexity. It does not defend against an
 * attacker who already runs our code, and nothing at this layer could.
 *
 * ## Why envelope encryption rather than encrypting directly with the master key
 *
 * Each credential gets its own random data key, and only that data key is
 * encrypted with the master key. Three things follow, and the third is the one
 * that matters:
 *
 * 1. The master key encrypts 32-byte values rather than arbitrary text, so it is
 *    used for a tiny, uniform amount of data.
 * 2. A compromised data key exposes exactly one credential.
 * 3. **Rotating the master key never touches the ciphertext.** Re-wrapping the data
 *    keys is a cheap update of one small column; re-encrypting every credential
 *    under a new master key is a migration that has to decrypt every secret in the
 *    database and can fail halfway. `keyVersion` records which master key wrapped
 *    each data key, so old and new can coexist during a rotation.
 *
 * ## AES-256-GCM, and why the auth tag is not optional
 *
 * GCM is authenticated encryption: the tag proves the ciphertext was not modified.
 * Without it, an attacker with write access to the database can flip bits in a
 * credential and the decryption still "succeeds", returning corrupted bytes that
 * get sent to a provider — or worse, in some constructions, chosen plaintext. The
 * tag turns tampering into a decryption failure, which is what we want.
 *
 * ## Operational warning
 *
 * `CREDENTIAL_ENCRYPTION_KEY` must be backed up outside the host that runs the
 * app. Losing it makes every stored credential permanently unrecoverable — there
 * is no recovery path by design, because a recovery path is also an attack path.
 * Every customer would have to re-enter every provider key.
 */

/** AES-256-GCM. 256-bit key, and the 96-bit IV the spec recommends for GCM. */
const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const DATA_KEY_BYTES = 32;

/**
 * The master key version this build writes.
 *
 * Bump it when introducing a new master key. Rows keep the version that wrapped
 * them, so a rotation can re-wrap in the background while both versions decrypt.
 */
const CURRENT_KEY_VERSION = "1";

/**
 * Loads and validates the master key.
 *
 * Read per call rather than cached in a module-level constant. A cached key
 * survives in memory for the process's whole life and shows up in a heap dump; a
 * key derived per operation is live for microseconds. The cost is a base64 decode,
 * which is nothing next to the network call that follows.
 *
 * The length check is not pedantry: Node accepts a short key for
 * `createCipheriv` in some configurations and silently pads it, which produces
 * ciphertext that only ever decrypts on the machine that made it.
 */
function masterKey(): Result<Buffer> {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEY;

  if (raw === undefined || raw === "") {
    return err(
      appError(
        "internal",
        "CREDENTIAL_ENCRYPTION_KEY is not set, so provider credentials cannot be stored or read.",
        { retryable: false },
      ),
    );
  }

  const key = Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES) {
    return err(
      appError(
        "internal",
        `CREDENTIAL_ENCRYPTION_KEY must decode to ${KEY_BYTES} bytes. Generate one with \`openssl rand -base64 32\`.`,
        // The decoded length, never any part of the value.
        { details: { decodedBytes: key.length }, retryable: false },
      ),
    );
  }

  return ok(key);
}

/** What the database stores for one credential. Every field is base64 text. */
export type EncryptedCredential = {
  readonly ciphertext: string;
  readonly iv: string;
  readonly authTag: string;
  readonly wrappedDataKey: string;
  readonly keyVersion: string;
};

/**
 * The plaintext credential fields, keyed by the registry's `CredentialField.key`.
 *
 * This type only ever exists in memory, between a form submission and encryption,
 * or between decryption and a provider call.
 */
export type CredentialFields = Readonly<Record<string, string>>;

/**
 * Encrypts a credential set.
 *
 * A fresh data key and a fresh IV every time. Reusing an IV under the same key in
 * GCM is catastrophic rather than merely weak — it leaks the XOR of the two
 * plaintexts and can expose the authentication subkey — so both come from
 * `randomBytes` on every call and neither is ever derived from the content.
 */
export function encryptCredential(fields: CredentialFields): Result<EncryptedCredential> {
  const key = masterKey();
  if (!key.ok) return key;

  const dataKey = randomBytes(DATA_KEY_BYTES);
  const iv = randomBytes(IV_BYTES);

  const cipher = createCipheriv(ALGORITHM, dataKey, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(fields), "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // The data key is itself encrypted, under the master key, with its own IV. That
  // IV is prefixed to the wrapped value rather than stored in its own column: it
  // is meaningless without the wrapped key it belongs to, and a separate column
  // invites the two being updated independently.
  const wrapIv = randomBytes(IV_BYTES);
  const wrapCipher = createCipheriv(ALGORITHM, key.value, wrapIv);
  const wrappedKey = Buffer.concat([wrapCipher.update(dataKey), wrapCipher.final()]);
  const wrapTag = wrapCipher.getAuthTag();

  // Zero the data key now that it is wrapped. Node may still hold copies in
  // intermediate buffers, so this is a reduction in exposure rather than a
  // guarantee — but the alternative is leaving the key sitting in a live buffer.
  dataKey.fill(0);

  return ok({
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    wrappedDataKey: Buffer.concat([wrapIv, wrapTag, wrappedKey]).toString("base64"),
    keyVersion: CURRENT_KEY_VERSION,
  });
}

/**
 * Decrypts a credential set.
 *
 * Every failure returns the same generic error regardless of cause: a wrong key, a
 * tampered ciphertext, and a truncated row are indistinguishable to the caller.
 * That is deliberate. Distinguishing "the tag did not verify" from "the key is
 * wrong" hands an attacker a decryption oracle, which is how padding-oracle
 * attacks work. The real cause goes in `cause` for the logs, never into the
 * message.
 */
export function decryptCredential(record: EncryptedCredential): Result<CredentialFields> {
  const key = masterKey();
  if (!key.ok) return key;

  try {
    const wrapped = Buffer.from(record.wrappedDataKey, "base64");

    // Layout: IV | tag | wrapped key. A truncated row would otherwise produce
    // confusing slices, so the length is checked before any of it is used.
    const minimumLength = IV_BYTES + 16 + DATA_KEY_BYTES;
    if (wrapped.length < minimumLength) {
      return err(credentialUnreadable());
    }

    const wrapIv = wrapped.subarray(0, IV_BYTES);
    const wrapTag = wrapped.subarray(IV_BYTES, IV_BYTES + 16);
    const wrappedKey = wrapped.subarray(IV_BYTES + 16);

    const unwrap = createDecipheriv(ALGORITHM, key.value, wrapIv);
    unwrap.setAuthTag(wrapTag);
    const dataKey = Buffer.concat([unwrap.update(wrappedKey), unwrap.final()]);

    const decipher = createDecipheriv(ALGORITHM, dataKey, Buffer.from(record.iv, "base64"));
    decipher.setAuthTag(Buffer.from(record.authTag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, "base64")),
      decipher.final(),
    ]);

    dataKey.fill(0);

    // SAFETY: the plaintext was produced by `encryptCredential`, which serialises a
    // `CredentialFields`, and GCM's auth tag has already proved these exact bytes
    // are the ones we wrote. A schema parse here would guard against nothing the
    // tag has not already ruled out.
    const fields = JSON.parse(plaintext.toString("utf8")) as CredentialFields;
    return ok(fields);
  } catch (cause) {
    return err(credentialUnreadable(cause));
  }
}

/**
 * The single failure any decryption problem produces.
 *
 * One message for every cause, so nothing here can be used as an oracle. The
 * message is still actionable for the operator who sees it, since the two real
 * causes are a rotated master key and a restored backup from a different
 * environment.
 */
function credentialUnreadable(cause?: unknown) {
  return appError(
    "internal",
    "A stored provider credential could not be decrypted. It was encrypted with a different CREDENTIAL_ENCRYPTION_KEY, or the stored value was modified.",
    cause === undefined ? { retryable: false } : { retryable: false, cause },
  );
}

/**
 * A hint the UI can show without ever decrypting.
 *
 * The last four characters, which is enough to tell two keys apart and not enough
 * to be worth stealing. Short values are masked entirely rather than partially
 * revealed: four of eight characters is a meaningful fraction of the secret.
 */
export function credentialHint(value: string): string {
  if (value.length <= 8) return "••••";
  return `••••${value.slice(-4)}`;
}

/**
 * Stores a credential, replacing whatever the workspace had for that provider.
 *
 * An upsert rather than an insert, matching the unique index on
 * (workspace, provider): a second key for the same provider is a replacement, and
 * two rows would leave the engine guessing which to use.
 *
 * `verifiedAt` is cleared on write, deliberately. A new key has not been tested
 * against the provider, and inheriting the old key's verified state would show a
 * green tick next to a credential nobody has ever successfully used.
 */
export async function putCredential(params: {
  readonly workspaceId: string;
  readonly provider: string;
  readonly kind: string;
  readonly fields: CredentialFields;
  /** Which field's tail to show in the UI. Usually the provider's primary secret. */
  readonly hintField?: string;
  /**
   * What to show instead, unmasked, for a connection whose label is not a secret, such as
   * the Google account a sign-in connected. Null or absent falls back to `hintField`.
   */
  readonly displayHint?: string | null;
}): Promise<Result<{ readonly id: string }>> {
  const encrypted = encryptCredential(params.fields);
  if (!encrypted.ok) return encrypted;

  const hintSource = params.hintField === undefined ? undefined : params.fields[params.hintField];
  const displayHint =
    params.displayHint ?? (hintSource === undefined ? null : credentialHint(hintSource));

  const db = getDb();

  const rows = await db
    .insert(schema.providerCredential)
    .values({
      workspaceId: params.workspaceId,
      provider: params.provider,
      kind: params.kind,
      ciphertext: encrypted.value.ciphertext,
      iv: encrypted.value.iv,
      authTag: encrypted.value.authTag,
      wrappedDataKey: encrypted.value.wrappedDataKey,
      keyVersion: encrypted.value.keyVersion,
      displayHint,
      verifiedAt: null,
      lastErrorMessage: null,
    })
    .onConflictDoUpdate({
      target: [schema.providerCredential.workspaceId, schema.providerCredential.provider],
      set: {
        kind: params.kind,
        ciphertext: encrypted.value.ciphertext,
        iv: encrypted.value.iv,
        authTag: encrypted.value.authTag,
        wrappedDataKey: encrypted.value.wrappedDataKey,
        keyVersion: encrypted.value.keyVersion,
        displayHint,
        verifiedAt: null,
        lastErrorMessage: null,
      },
    })
    .returning({ id: schema.providerCredential.id });

  const row = rows[0];
  if (row === undefined) {
    return err(appError("internal", "The credential was not stored.", { retryable: true }));
  }

  return ok({ id: row.id });
}

/**
 * Reads and decrypts one workspace's credential for a provider.
 *
 * **Every read is workspace-scoped in the query itself**, not filtered afterwards.
 * A query that fetches by provider alone and checks the workspace in application
 * code is one early `return` away from handing one customer's Twilio credentials
 * to another.
 *
 * Returns `credential_missing` rather than `not_found` when there is no row,
 * because the two mean different things to the caller: the fix is for the user to
 * connect the provider, not to retry.
 */
export async function getCredential(params: {
  readonly workspaceId: string;
  readonly provider: string;
}): Promise<Result<CredentialFields>> {
  const db = getDb();

  const rows = await db
    .select({
      ciphertext: schema.providerCredential.ciphertext,
      iv: schema.providerCredential.iv,
      authTag: schema.providerCredential.authTag,
      wrappedDataKey: schema.providerCredential.wrappedDataKey,
      keyVersion: schema.providerCredential.keyVersion,
    })
    .from(schema.providerCredential)
    .where(
      and(
        eq(schema.providerCredential.workspaceId, params.workspaceId),
        eq(schema.providerCredential.provider, params.provider),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (row === undefined) {
    return err(
      appError(
        "credential_missing",
        `This workspace has no ${params.provider} credentials. Add them on the Connections page.`,
        { details: { provider: params.provider }, retryable: false },
      ),
    );
  }

  return decryptCredential(row);
}

/**
 * Confirms a stored credential still decrypts, without returning it.
 *
 * For a health check or a post-rotation sweep: it answers "can we still read
 * this?" without the plaintext entering the caller's scope, where it could end up
 * in a log line or a response body.
 */
export async function verifyCredentialReadable(params: {
  readonly workspaceId: string;
  readonly provider: string;
}): Promise<boolean> {
  const result = await getCredential(params);
  return result.ok;
}

/**
 * What the settings UI is allowed to know about a stored credential.
 *
 * Every field here is safe to send to a browser, and the type exists to make that
 * claim checkable: there is no `ciphertext`, no `wrappedDataKey`, and above all no
 * plaintext. `displayHint` is the masked tail `credentialHint` produced at write
 * time, which is the only part of a secret that ever leaves this module.
 *
 * A named type rather than an inline select shape because the providers page, the
 * agent builder, and any future health check all need the same answer to "what is
 * connected?", and three hand-written selects are three chances for one to add a
 * column it should not.
 */
export type CredentialSummary = {
  readonly provider: string;
  readonly kind: string;
  /** Masked tail, such as `••••a91f`. Never the value itself. */
  readonly displayHint: string | null;
  /** When a test against the provider last succeeded, or null if never. */
  readonly verifiedAt: Date | null;
  /** Why the last test failed. A provider's message, never a credential. */
  readonly lastErrorMessage: string | null;
  readonly updatedAt: Date;
};

/**
 * Every credential a workspace has connected, as metadata only.
 *
 * The column list is the security boundary and is written out explicitly rather
 * than selecting the row: `select()` with no argument would return the ciphertext
 * and the wrapped data key, and from there one careless `return row` in a server
 * action puts them in a React prop. Naming the six safe columns means the unsafe
 * ones are not in scope to leak.
 *
 * Scoped by workspace in the query itself, for the reason `getCredential`
 * explains: a filter applied after the fetch is one early return away from
 * showing another tenant's connections.
 */
export async function listCredentials(params: {
  readonly workspaceId: string;
}): Promise<readonly CredentialSummary[]> {
  const db = getDb();

  return db
    .select({
      provider: schema.providerCredential.provider,
      kind: schema.providerCredential.kind,
      displayHint: schema.providerCredential.displayHint,
      verifiedAt: schema.providerCredential.verifiedAt,
      lastErrorMessage: schema.providerCredential.lastErrorMessage,
      updatedAt: schema.providerCredential.updatedAt,
    })
    .from(schema.providerCredential)
    .where(eq(schema.providerCredential.workspaceId, params.workspaceId));
}

/**
 * Records the outcome of a test against the provider.
 *
 * Success sets `verifiedAt` and clears the error; failure does the opposite,
 * rather than leaving a stale `verifiedAt` beside a fresh error. A credential that
 * worked last week and fails today is not verified, and showing both a green tick
 * and an error message is how a user concludes the page is lying.
 *
 * `message` is a provider's own error text, which is safe: the adapters build it
 * from a status code and a truncated response body, and `providerFetch` documents
 * that it never includes a request header. It must never be handed a credential.
 *
 * The update is scoped by workspace *and* provider, so a crafted provider id
 * cannot mark another tenant's credential verified.
 */
export async function recordCredentialVerification(params: {
  readonly workspaceId: string;
  readonly provider: string;
  readonly succeeded: boolean;
  readonly message?: string;
}): Promise<void> {
  const db = getDb();

  await db
    .update(schema.providerCredential)
    .set({
      verifiedAt: params.succeeded ? new Date() : null,
      lastErrorMessage: params.succeeded ? null : (params.message ?? null),
    })
    .where(
      and(
        eq(schema.providerCredential.workspaceId, params.workspaceId),
        eq(schema.providerCredential.provider, params.provider),
      ),
    );
}

/**
 * Forgets a credential.
 *
 * A hard delete rather than a soft one. A disconnected provider's secret has no
 * further use, and keeping the ciphertext around "in case" is the liability the
 * note on `providerCredential` describes — the value of deleting is that the
 * encrypted secret is genuinely gone.
 *
 * Returns whether a row matched, so the caller can distinguish disconnecting a
 * provider from disconnecting one that was never connected without a second query.
 */
export async function deleteCredential(params: {
  readonly workspaceId: string;
  readonly provider: string;
}): Promise<boolean> {
  const db = getDb();

  const deleted = await db
    .delete(schema.providerCredential)
    .where(
      and(
        eq(schema.providerCredential.workspaceId, params.workspaceId),
        eq(schema.providerCredential.provider, params.provider),
      ),
    )
    .returning({ id: schema.providerCredential.id });

  return deleted.length > 0;
}

/** What `copyCredentials` did, per source credential. */
export type CredentialCopy = {
  /** Old credential id to the new workspace's copy, for remapping references such as a tool's. */
  readonly copiedIds: ReadonlyMap<string, string>;
  /** Providers whose stored credential could not be decrypted, so nothing was copied for them. */
  readonly unreadableProviders: readonly string[];
};

/**
 * Gives one workspace a copy of every credential another has connected.
 *
 * For a new workspace set up from an existing one. Each copy is decrypted and encrypted
 * again rather than having its row duplicated, so it gets its own data key and IV like any
 * other credential: the property this module's header rests on, one data key per row,
 * holds for copies too. From then on the two are independent rows, and replacing a key in
 * one workspace leaves the other's alone.
 *
 * `verifiedAt` starts null, as `putCredential` explains: a test in the old workspace says
 * nothing about calls placed from the new one. A credential that no longer decrypts is
 * skipped and reported by provider, never by value, so the caller can tell the user which
 * connections to add again.
 *
 * Takes the executor rather than calling `getDb`, so a caller can copy inside the same
 * transaction that creates the workspace.
 */
export async function copyCredentials(
  db: DatabaseExecutor,
  params: { readonly fromWorkspaceId: string; readonly toWorkspaceId: string },
): Promise<Result<CredentialCopy>> {
  const rows = await db
    .select({
      id: schema.providerCredential.id,
      provider: schema.providerCredential.provider,
      kind: schema.providerCredential.kind,
      displayHint: schema.providerCredential.displayHint,
      ciphertext: schema.providerCredential.ciphertext,
      iv: schema.providerCredential.iv,
      authTag: schema.providerCredential.authTag,
      wrappedDataKey: schema.providerCredential.wrappedDataKey,
      keyVersion: schema.providerCredential.keyVersion,
    })
    .from(schema.providerCredential)
    .where(eq(schema.providerCredential.workspaceId, params.fromWorkspaceId));

  const copiedIds = new Map<string, string>();
  const unreadableProviders: string[] = [];

  for (const row of rows) {
    const fields = decryptCredential(row);
    if (!fields.ok) {
      unreadableProviders.push(row.provider);
      continue;
    }
    const encrypted = encryptCredential(fields.value);
    // A missing master key fails every row the same way, so it fails the copy rather
    // than being reported as a list of unreadable providers.
    if (!encrypted.ok) return encrypted;

    // oxlint-disable-next-line no-await-in-loop -- one transaction runs one query at a time.
    const [inserted] = await db
      .insert(schema.providerCredential)
      .values({
        workspaceId: params.toWorkspaceId,
        provider: row.provider,
        kind: row.kind,
        ...encrypted.value,
        displayHint: row.displayHint,
        verifiedAt: null,
        lastErrorMessage: null,
      })
      .returning({ id: schema.providerCredential.id });
    if (inserted === undefined) {
      return err(appError("internal", "A copied credential was not stored.", { retryable: true }));
    }
    copiedIds.set(row.id, inserted.id);
  }

  return ok({ copiedIds, unreadableProviders });
}

/**
 * Whether two secrets match, in constant time.
 *
 * Exported for webhook signature checks in the telephony adapters. A `===`
 * comparison on secrets returns as soon as it finds a differing byte, and the
 * timing difference is measurable across a network — enough to recover a signature
 * byte by byte. Length is compared first because `timingSafeEqual` throws on
 * mismatched lengths, and a length difference is not itself a secret.
 */
export function secretsMatch(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
