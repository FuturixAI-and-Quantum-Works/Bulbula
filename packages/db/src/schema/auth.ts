import { relations } from "drizzle-orm";
import { boolean, index, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

/**
 * Better Auth's own tables.
 *
 * ## Why these are hand-written, and how they were derived
 *
 * Better Auth owns these rows: it writes sessions, hashes passwords, and manages
 * organization membership. Our schema only has to describe them accurately enough
 * for the Drizzle adapter to read and write.
 *
 * Normally its CLI generates this file. We cannot use it: the CLI supports every
 * ORM it can find, so installing it drags Prisma, better-sqlite3, and Kysely in
 * as optional peers, and that resolved `drizzle-orm` into two physically
 * different copies — the app's and `@voxai/db`'s — which fails at build with
 * "separate declarations of a private property".
 *
 * So instead of transcribing the documentation, which is how a schema silently
 * drifts from what the library expects on its next release, these were generated
 * from `getAuthTables()` — the same function the CLI itself calls — run against
 * our exact plugin set. Every column, nullability, uniqueness constraint, and
 * cascade below came from that output.
 *
 * **If you change the plugin list in `apps/web/lib/auth.ts`, re-derive this
 * file.** A plugin adds columns, and a missing one surfaces as a login that fails
 * at runtime rather than as a type error. The introspection is a dozen lines:
 * call `getAuthTables({ plugins: [...] })` and print `table.fields`.
 *
 * ## Conventions
 *
 * `text` for every id rather than `uuid`, because Better Auth generates its own
 * ids as strings and does not ask the database for them. `timestamp` without a
 * timezone would store a local wall-clock time and compare wrongly across
 * regions, so every one is `withTimezone`.
 */

/**
 * A person. One row per human, regardless of how many workspaces they belong to.
 *
 * `emailVerified` has a default because Better Auth expects to insert without it
 * on a password signup.
 */
export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Every sign-in looks a user up by email, and the unique constraint above
    // already provides the index. This one is for the case-insensitive lookups
    // the admin surfaces do.
    index("user_email_idx").on(table.email),
  ],
);

/**
 * A signed-in browser session.
 *
 * `activeOrganizationId` is the field our whole multi-tenancy rests on: it is how
 * the server knows which workspace a request is scoped to. See the note in
 * `apps/web/lib/session.ts` for why this lives in the session rather than in the
 * URL — a workspace id in a URL is something a user can edit, and every query
 * would then have to re-verify membership.
 *
 * Not a foreign key to `organization`, deliberately. Better Auth clears it by
 * writing null rather than by relying on a cascade, and a constraint here would
 * make deleting an organization fail while any member still had it selected.
 */
export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    activeOrganizationId: text("active_organization_id"),
  },
  (table) => [
    // Signing out everywhere, and the session sweeper, both query by user.
    index("session_user_id_idx").on(table.userId),
    // The expiry sweep scans this.
    index("session_expires_at_idx").on(table.expiresAt),
  ],
);

/**
 * A credential: either a password, or a link to an OAuth provider.
 *
 * `password` holds a hash, never a plaintext, and Better Auth owns the hashing.
 * Nothing in our code should ever read this column.
 */
export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    /**
     * Present because Better Auth 1.7 reports it as required. It distinguishes
     * two accounts from the same provider, which OIDC needs.
     */
    issuer: text("issuer").notNull(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("account_user_id_idx").on(table.userId),
    // One account per provider identity, so a repeated OAuth callback cannot
    // create a duplicate.
    unique("account_provider_account_unique").on(table.providerId, table.accountId),
  ],
);

/**
 * Short-lived tokens: email verification, password reset.
 *
 * Rows here are garbage after `expiresAt` and are swept rather than kept.
 */
export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Every verification checks by identifier, and the sweeper scans by expiry.
    index("verification_identifier_idx").on(table.identifier),
    index("verification_expires_at_idx").on(table.expiresAt),
  ],
);

/**
 * A tenant, as Better Auth models it.
 *
 * Our own `workspace` table holds the domain state alongside this: balance,
 * timezone, plan. The two are one-to-one and joined on `workspace.organizationId`.
 * Keeping them separate means Better Auth can migrate its own table freely while
 * our columns stay ours.
 *
 * `createdAt` has no default here because the library reports it as required
 * without one and always supplies a value.
 */
export const organization = pgTable("organization", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  metadata: text("metadata"),
});

/**
 * Someone's membership of a workspace, and their role in it.
 *
 * `role` is a string rather than an enum because Better Auth writes the values
 * ("owner", "admin", "member") and an enum here would reject any role a future
 * version adds. `canAdminister()` in `apps/web/lib/session.ts` is the single
 * place that interprets it.
 *
 * The cascades are ours rather than the library's: it reports no `onDelete` for
 * these, which would leave a membership row pointing at a deleted organization.
 */
export const member = pgTable(
  "member",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    // Listing a workspace's members, and listing a user's workspaces for the
    // switcher, are the two hot queries.
    index("member_organization_id_idx").on(table.organizationId),
    index("member_user_id_idx").on(table.userId),
    // Nobody is a member of the same workspace twice, which would otherwise let
    // one person hold two different roles in it.
    unique("member_organization_user_unique").on(table.organizationId, table.userId),
  ],
);

/**
 * A pending invitation to join a workspace.
 *
 * Deliberately not unique on (organization, email): an invitation that expired or
 * was rejected stays as a record, and the same person can be invited again.
 */
export const invitation = pgTable(
  "invitation",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role"),
    status: text("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("invitation_organization_id_idx").on(table.organizationId),
    // Accepting an invitation looks it up by the recipient's address.
    index("invitation_email_idx").on(table.email),
  ],
);

/**
 * ## Relations, and why they are not optional here
 *
 * `apps/web/lib/auth.ts` sets `advanced.database.joins: true`, which makes the
 * Drizzle adapter resolve a session with one relational query instead of several
 * sequential ones. That path calls `db.query[model].findFirst({ with: ... })`, and
 * Drizzle's relational API only works for tables that declare `relations()`. Without
 * them the query does not degrade or fall back — it throws
 * `Cannot read properties of undefined (reading 'referencedTable')` from
 * `normalizeRelation`, and the failure surfaces as a 500 on sign-up rather than as
 * anything naming the real problem.
 *
 * These were missing while `joins: true` was already set, so creating an organization
 * failed outright. Verified by reproducing the throw against this schema, then
 * confirming sign-up and workspace creation succeed once the relations below exist.
 *
 * **The names matter and are not free choices.** The adapter derives each key in its
 * `with` clause from the model name: singular for a one-to-one, pluralised with a
 * trailing `s` for a one-to-many. So `session.user` and `member.user` are singular,
 * and `user.sessions`, `user.accounts`, `user.members`, `organization.members`, and
 * `organization.invitations` are plural. Renaming any of them to read better would
 * silently reintroduce the same crash.
 *
 * They are declared here at the foot of the file rather than beside each table so the
 * whole graph can be read at once, which is how a missing edge becomes obvious.
 */

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  members: many(member),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));

export const organizationRelations = relations(organization, ({ many }) => ({
  members: many(member),
  invitations: many(invitation),
}));

export const memberRelations = relations(member, ({ one }) => ({
  user: one(user, { fields: [member.userId], references: [user.id] }),
  organization: one(organization, {
    fields: [member.organizationId],
    references: [organization.id],
  }),
}));

/**
 * `inviter` names the relation rather than `user`, because this table points at
 * `user` twice in spirit — the invitee is an email address, not a row — and the
 * adapter never joins from `invitation` to a user, so no derived name is at stake.
 */
export const invitationRelations = relations(invitation, ({ one }) => ({
  organization: one(organization, {
    fields: [invitation.organizationId],
    references: [organization.id],
  }),
  inviter: one(user, { fields: [invitation.inviterId], references: [user.id] }),
}));
