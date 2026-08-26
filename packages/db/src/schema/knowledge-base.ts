import { relations, sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { workspace } from "./workspace";

/**
 * Knowledge bases: documents an agent can quote from mid-call.
 *
 * Retrieval runs inside a live conversation, so the latency budget is tens of
 * milliseconds rather than the second a batch search can take. That rules out an
 * external vector service on a separate network hop and is why embeddings live in
 * Postgres via pgvector, alongside the rest of the data.
 */

export const knowledgeBase = pgTable(
  "knowledge_base",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),

    name: text("name").notNull(),
    description: text("description"),

    /** `pending`, `processing`, `ready`, `failed`. */
    status: text("status").notNull().default("pending"),
    /** Why ingestion failed, written for the user rather than the log. */
    errorMessage: text("error_message"),

    /**
     * Characters per chunk, and the overlap between neighbours.
     *
     * Overlap exists because a chunk boundary landing mid-sentence loses the
     * answer that spans it. Both are per knowledge base rather than global, since
     * a policy document and a product catalogue want very different chunk sizes.
     */
    chunkSize: integer("chunk_size").notNull().default(512),
    chunkOverlap: integer("chunk_overlap").notNull().default(128),

    /**
     * The embedding model used. Stored because it cannot change without
     * re-embedding everything: vectors from two models are not comparable, and
     * mixing them returns confident nonsense.
     */
    embeddingModel: text("embedding_model").notNull().default("text-embedding-3-small"),
    embeddingDimensions: integer("embedding_dimensions").notNull().default(1536),

    /** How many chunks to retrieve per query. */
    topK: integer("top_k").notNull().default(5),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("knowledge_base_workspace_name_key").on(table.workspaceId, table.name),
    index("knowledge_base_workspace_idx").on(table.workspaceId),
  ],
);

/** One uploaded file or scraped page. */
export const knowledgeSource = pgTable(
  "knowledge_source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    knowledgeBaseId: uuid("knowledge_base_id")
      .notNull()
      .references(() => knowledgeBase.id, { onDelete: "cascade" }),

    /** `file` or `url`. */
    kind: text("kind").notNull(),
    /** Original filename, or the URL that was fetched. */
    origin: text("origin").notNull(),
    /** Where the raw file sits in object storage, for re-ingestion. */
    storageKey: text("storage_key"),
    mimeType: text("mime_type"),
    byteSize: integer("byte_size"),

    status: text("status").notNull().default("pending"),
    errorMessage: text("error_message"),
    chunkCount: integer("chunk_count").notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [index("knowledge_source_base_idx").on(table.knowledgeBaseId)],
);

/**
 * One embedded chunk.
 *
 * The vector column is fixed at 1536 dimensions, matching the default embedding
 * model. pgvector needs the dimension in the column type, so supporting a model
 * with a different width means a second table rather than a wider column.
 */
export const knowledgeChunk = pgTable(
  "knowledge_chunk",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    knowledgeBaseId: uuid("knowledge_base_id")
      .notNull()
      .references(() => knowledgeBase.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => knowledgeSource.id, { onDelete: "cascade" }),

    /** Position within its source, so neighbouring chunks can be fetched for context. */
    ordinal: integer("ordinal").notNull(),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }).notNull(),

    /** Page number, heading, or section, so a quote can be attributed. */
    metadata: jsonb("metadata").$type<Record<string, string>>(),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // HNSW rather than IVFFlat: it needs no training pass, so a knowledge base is
    // queryable as soon as its first chunks land instead of after a rebuild, and
    // its recall at low latency is better. Cosine distance, matching how the
    // embedding models are trained.
    index("knowledge_chunk_embedding_idx").using("hnsw", table.embedding.op("vector_cosine_ops")),
    // Retrieval always filters to one knowledge base before ranking, so this
    // index keeps the vector scan from touching another base's chunks.
    index("knowledge_chunk_base_idx").on(table.knowledgeBaseId),
    uniqueIndex("knowledge_chunk_source_ordinal_key").on(table.sourceId, table.ordinal),
  ],
);

export const knowledgeBaseRelations = relations(knowledgeBase, ({ one, many }) => ({
  workspace: one(workspace, { fields: [knowledgeBase.workspaceId], references: [workspace.id] }),
  sources: many(knowledgeSource),
  chunks: many(knowledgeChunk),
}));

export const knowledgeSourceRelations = relations(knowledgeSource, ({ one, many }) => ({
  knowledgeBase: one(knowledgeBase, {
    fields: [knowledgeSource.knowledgeBaseId],
    references: [knowledgeBase.id],
  }),
  chunks: many(knowledgeChunk),
}));

export const knowledgeChunkRelations = relations(knowledgeChunk, ({ one }) => ({
  knowledgeBase: one(knowledgeBase, {
    fields: [knowledgeChunk.knowledgeBaseId],
    references: [knowledgeBase.id],
  }),
  source: one(knowledgeSource, {
    fields: [knowledgeChunk.sourceId],
    references: [knowledgeSource.id],
  }),
}));
