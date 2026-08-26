import { relations, sql } from "drizzle-orm";
import { bigint, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organization } from "./auth";

/**
 * Workspaces: the tenant boundary.
 *
 * Every other table in the product hangs off a workspace, and every query filters
 * by it. That is deliberate rather than incidental: a voice platform holds call
 * recordings and transcripts, so a query that forgets its workspace filter leaks
 * one customer's phone conversations to another. Making `workspaceId` a
 * non-nullable foreign key on every owned table means the compiler asks about it
 * at insert time.
 *
 * Better Auth's organization plugin owns membership and invitations, so those
 * tables are generated rather than written here. This is the workspace's own
 * domain state: its plan, its balance, its settings.
 */

export const workspace = pgTable(
  "workspace",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /**
     * The Better Auth organization this workspace mirrors.
     *
     * `text` rather than `uuid` because Better Auth generates its own id format,
     * and coercing it here would break the join the moment that format changes.
     *
     * The cascade is load-bearing. This column carried no foreign key at all until
     * `schema/auth.ts` existed — there was no `organization` table in our schema to
     * point at — and the consequence was that deleting an organization left this
     * row behind. An orphaned workspace still owns its `provider_credential` rows,
     * so a deleted tenant's encrypted API keys survived indefinitely with no owner
     * and no way to reach them: precisely the liability the note on that table
     * says cascade exists to prevent. Found by a smoke test leaving a workspace
     * whose organization was gone.
     */
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),

    name: text("name").notNull(),
    /** URL segment. Lowercase, unique across the platform. */
    slug: text("slug").notNull(),

    /**
     * Available credit in micro-dollars, so a fraction of a cent stays exact.
     *
     * `bigint` rather than numeric or double: money in integer micro-dollars is
     * exact under addition, where a float drifts once you sum thousands of
     * per-call costs. `mode: "number"` is safe here because the value cannot
     * approach 2^53; that would be nine billion dollars of credit.
     *
     * Signed on purpose. A call already in progress can push the balance
     * negative, and refusing to represent that would mean either cutting off a
     * live conversation or silently under-billing.
     */
    balanceMicros: bigint("balance_micros", { mode: "number" }).notNull().default(0),

    /**
     * Stop placing new calls below this balance. A floor rather than zero, so a
     * campaign cannot spend the last of a balance part-way into a call and cut
     * the conversation off mid-sentence.
     */
    balanceFloorMicros: bigint("balance_floor_micros", { mode: "number" }).notNull().default(0),

    /** IANA zone used for scheduling and for rendering timestamps. */
    timezone: text("timezone").notNull().default("UTC"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("workspace_slug_key").on(table.slug),
    uniqueIndex("workspace_organization_key").on(table.organizationId),
  ],
);

/**
 * Provider credentials, encrypted at rest.
 *
 * The database never sees a plaintext key. The application generates a random
 * data key per credential, encrypts the secret with it, then encrypts that data
 * key under a master key held only in the environment. What lands here is
 * ciphertext plus the parameters needed to reverse it, which means a database
 * dump on its own is useless without the master key.
 *
 * `keyVersion` exists so the master key can be rotated without a downtime
 * migration: new writes use the new version while old rows stay readable, and a
 * background job re-wraps them.
 */
export const providerCredential = pgTable(
  "provider_credential",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      // Cascade: a deleted workspace's credentials have no meaning and must not
      // outlive it. This is the one place cascade is unambiguously right, since a
      // stranded encrypted secret is a liability rather than an orphaned record.
      .references(() => workspace.id, { onDelete: "cascade" }),

    /** Which provider, matching an id in the core provider registry. */
    provider: text("provider").notNull(),
    /** Which kind of provider, so a lookup does not have to scan the registry. */
    kind: text("kind").notNull(),

    /**
     * The encrypted credential fields, as a JSON object of field name to
     * ciphertext. Stored as text rather than jsonb because it is opaque to the
     * database: nothing will ever query inside it, and jsonb would invite someone
     * to try.
     */
    ciphertext: text("ciphertext").notNull(),
    /** Base64 initialisation vector. Unique per encryption, never reused. */
    iv: text("iv").notNull(),
    /** Base64 GCM authentication tag, which is what detects tampering. */
    authTag: text("auth_tag").notNull(),
    /** The data key, itself encrypted under the master key. */
    wrappedDataKey: text("wrapped_data_key").notNull(),
    /** Which master key version wrapped the data key. */
    keyVersion: text("key_version").notNull().default("1"),

    /**
     * A masked hint for the UI, such as the last four characters. Plaintext by
     * design and safe to display: it is what lets a user tell two keys apart
     * without us ever decrypting one to show it.
     */
    displayHint: text("display_hint"),

    /** Whether a test call against the provider succeeded, and when. */
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastErrorMessage: text("last_error_message"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    // One credential per provider per workspace. A second key for the same
    // provider is an update, not an insert, and without this constraint the
    // engine would have to guess which of two to use.
    uniqueIndex("provider_credential_workspace_provider_key").on(table.workspaceId, table.provider),
    index("provider_credential_workspace_idx").on(table.workspaceId),
  ],
);

export const workspaceRelations = relations(workspace, ({ many }) => ({
  credentials: many(providerCredential),
}));

export const providerCredentialRelations = relations(providerCredential, ({ one }) => ({
  workspace: one(workspace, {
    fields: [providerCredential.workspaceId],
    references: [workspace.id],
  }),
}));
