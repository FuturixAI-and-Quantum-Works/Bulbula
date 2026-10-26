ALTER TABLE "call" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "call" ADD COLUMN "analyzed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "goal" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "collect_fields" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "outcomes" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "call_analysis_pending_idx" ON "call" USING btree ("ended_at") WHERE "call"."batch_id" is not null and "call"."ended_at" is not null and "call"."analyzed_at" is null;