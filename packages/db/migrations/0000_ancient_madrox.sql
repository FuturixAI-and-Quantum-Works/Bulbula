-- pgvector, for knowledge base retrieval. Added by hand because drizzle-kit does
-- not emit it: it sees the `vector(1536)` column type but not the extension that
-- provides it, so a generated-only migration fails on a fresh database with
-- `type "vector" does not exist`. Render's Postgres ships the extension available
-- but not enabled.
--
-- Keep this at the top of the first migration. Re-generating this file drops it,
-- which is why it is called out here rather than left as a silent edit.
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint

CREATE TABLE "provider_credential" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"kind" text NOT NULL,
	"ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"auth_tag" text NOT NULL,
	"wrapped_data_key" text NOT NULL,
	"key_version" text DEFAULT '1' NOT NULL,
	"display_hint" text,
	"verified_at" timestamp with time zone,
	"last_error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"balance_micros" bigint DEFAULT 0 NOT NULL,
	"balance_floor_micros" bigint DEFAULT 0 NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"current_version" integer,
	"archived_at" timestamp with time zone,
	"inbound_phone_number_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"config" jsonb NOT NULL,
	"system_prompt" text DEFAULT '' NOT NULL,
	"localized_prompts" jsonb,
	"change_note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tool" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"kind" text NOT NULL,
	"definition" jsonb NOT NULL,
	"credential_id" uuid,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "call" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"agent_version" integer NOT NULL,
	"batch_id" uuid,
	"direction" text NOT NULL,
	"status" text NOT NULL,
	"hangup_reason" text,
	"error_message" text,
	"telephony_provider" text NOT NULL,
	"provider_call_id" text,
	"from_number" text,
	"to_number" text,
	"duration_sec" integer DEFAULT 0 NOT NULL,
	"ring_duration_sec" integer,
	"recording_url" text,
	"provider_hangup_code" text,
	"cost_transcriber_micros" bigint DEFAULT 0 NOT NULL,
	"cost_llm_micros" bigint DEFAULT 0 NOT NULL,
	"cost_synthesizer_micros" bigint DEFAULT 0 NOT NULL,
	"cost_telephony_micros" bigint DEFAULT 0 NOT NULL,
	"cost_platform_micros" bigint DEFAULT 0 NOT NULL,
	"variables" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"extracted_data" jsonb,
	"summary" text,
	"answered_by_voicemail" boolean DEFAULT false NOT NULL,
	"turn_count" integer DEFAULT 0 NOT NULL,
	"user_interrupted_agent" integer DEFAULT 0 NOT NULL,
	"agent_interrupted_user" integer DEFAULT 0 NOT NULL,
	"median_response_ms" integer,
	"p95_response_ms" integer,
	"talk_to_listen_ratio" real,
	"idempotency_key" text,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transcript_turn" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"call_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"role" text NOT NULL,
	"text" text NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"interrupted" boolean DEFAULT false NOT NULL,
	"latency_transcriber_ms" integer,
	"latency_llm_ms" integer,
	"latency_synthesizer_ms" integer,
	"latency_total_ms" integer,
	"tool_calls" jsonb,
	"confidence" real,
	"language" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "phone_number" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"e164" text NOT NULL,
	"provider" text NOT NULL,
	"provider_number_id" text,
	"country" text NOT NULL,
	"label" text,
	"voice_enabled" boolean DEFAULT true NOT NULL,
	"sms_enabled" boolean DEFAULT false NOT NULL,
	"inbound_agent_id" uuid,
	"ivr_config" jsonb,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"from_number_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"concurrency" integer DEFAULT 10 NOT NULL,
	"retry_config" jsonb,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"to_number" text NOT NULL,
	"variables" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_call_id" uuid,
	"next_attempt_at" timestamp with time zone,
	"reference_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_base" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"error_message" text,
	"chunk_size" integer DEFAULT 512 NOT NULL,
	"chunk_overlap" integer DEFAULT 128 NOT NULL,
	"embedding_model" text DEFAULT 'text-embedding-3-small' NOT NULL,
	"embedding_dimensions" integer DEFAULT 1536 NOT NULL,
	"top_k" integer DEFAULT 5 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_chunk" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"knowledge_base_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"content" text NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"knowledge_base_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"origin" text NOT NULL,
	"storage_key" text,
	"mime_type" text,
	"byte_size" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"error_message" text,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "daily_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"day" timestamp with time zone NOT NULL,
	"agent_id" uuid,
	"call_count" bigint DEFAULT 0 NOT NULL,
	"answered_count" bigint DEFAULT 0 NOT NULL,
	"total_duration_sec" bigint DEFAULT 0 NOT NULL,
	"total_cost_micros" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_micros" bigint NOT NULL,
	"description" text NOT NULL,
	"reference_id" uuid,
	"reference_kind" text,
	"breakdown" jsonb,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "provider_credential" ADD CONSTRAINT "provider_credential_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_version" ADD CONSTRAINT "agent_version_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_version" ADD CONSTRAINT "agent_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call" ADD CONSTRAINT "call_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call" ADD CONSTRAINT "call_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transcript_turn" ADD CONSTRAINT "transcript_turn_call_id_call_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."call"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_number" ADD CONSTRAINT "phone_number_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_number" ADD CONSTRAINT "phone_number_inbound_agent_id_agent_id_fk" FOREIGN KEY ("inbound_agent_id") REFERENCES "public"."agent"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_contact" ADD CONSTRAINT "campaign_contact_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_base" ADD CONSTRAINT "knowledge_base_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunk" ADD CONSTRAINT "knowledge_chunk_knowledge_base_id_knowledge_base_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_base"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunk" ADD CONSTRAINT "knowledge_chunk_source_id_knowledge_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."knowledge_source"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_source" ADD CONSTRAINT "knowledge_source_knowledge_base_id_knowledge_base_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_base"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_usage" ADD CONSTRAINT "daily_usage_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_credential_workspace_provider_key" ON "provider_credential" USING btree ("workspace_id","provider");--> statement-breakpoint
CREATE INDEX "provider_credential_workspace_idx" ON "provider_credential" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_slug_key" ON "workspace" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_organization_key" ON "workspace" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "agent_workspace_updated_idx" ON "agent" USING btree ("workspace_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "agent_workspace_name_key" ON "agent" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_version_agent_version_key" ON "agent_version" USING btree ("agent_id","version");--> statement-breakpoint
CREATE INDEX "agent_version_lookup_idx" ON "agent_version" USING btree ("agent_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "tool_workspace_name_key" ON "tool" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE INDEX "tool_workspace_idx" ON "tool" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "call_workspace_created_idx" ON "call" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "call_agent_created_idx" ON "call" USING btree ("agent_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "call_dispatch_idx" ON "call" USING btree ("status","scheduled_at") WHERE "call"."status" in ('scheduled', 'queued');--> statement-breakpoint
CREATE INDEX "call_batch_idx" ON "call" USING btree ("batch_id") WHERE "call"."batch_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "call_idempotency_key" ON "call" USING btree ("workspace_id","idempotency_key") WHERE "call"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "transcript_turn_call_sequence_key" ON "transcript_turn" USING btree ("call_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "phone_number_e164_key" ON "phone_number" USING btree ("e164");--> statement-breakpoint
CREATE INDEX "phone_number_workspace_idx" ON "phone_number" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "phone_number_inbound_idx" ON "phone_number" USING btree ("e164","inbound_agent_id");--> statement-breakpoint
CREATE INDEX "campaign_workspace_created_idx" ON "campaign" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "campaign_contact_claim_idx" ON "campaign_contact" USING btree ("campaign_id","next_attempt_at") WHERE "campaign_contact"."status" in ('pending', 'dialing');--> statement-breakpoint
CREATE INDEX "campaign_contact_status_idx" ON "campaign_contact" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_contact_reference_key" ON "campaign_contact" USING btree ("campaign_id","reference_id") WHERE "campaign_contact"."reference_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_base_workspace_name_key" ON "knowledge_base" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE INDEX "knowledge_base_workspace_idx" ON "knowledge_base" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "knowledge_chunk_embedding_idx" ON "knowledge_chunk" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "knowledge_chunk_base_idx" ON "knowledge_chunk" USING btree ("knowledge_base_id");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_chunk_source_ordinal_key" ON "knowledge_chunk" USING btree ("source_id","ordinal");--> statement-breakpoint
CREATE INDEX "knowledge_source_base_idx" ON "knowledge_source" USING btree ("knowledge_base_id");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_usage_workspace_day_agent_key" ON "daily_usage" USING btree ("workspace_id","day","agent_id");--> statement-breakpoint
CREATE INDEX "daily_usage_workspace_day_idx" ON "daily_usage" USING btree ("workspace_id","day" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ledger_entry_workspace_created_idx" ON "ledger_entry" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_entry_idempotency_key" ON "ledger_entry" USING btree ("workspace_id","idempotency_key") WHERE "ledger_entry"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "ledger_entry_reference_idx" ON "ledger_entry" USING btree ("reference_id") WHERE "ledger_entry"."reference_id" is not null;