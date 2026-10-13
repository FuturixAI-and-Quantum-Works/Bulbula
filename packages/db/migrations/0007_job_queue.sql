CREATE TABLE "job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"idempotency_key" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"lock_token" uuid,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "job_state_check" CHECK ("job"."state" in ('pending', 'running', 'completed', 'skipped', 'dead_letter'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "job_live_idempotency_key" ON "job" USING btree ("kind","idempotency_key") WHERE "job"."idempotency_key" is not null and "job"."state" in ('pending', 'running');--> statement-breakpoint
CREATE INDEX "job_pending_run_at_idx" ON "job" USING btree ("run_at") WHERE "job"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "job_running_locked_until_idx" ON "job" USING btree ("locked_until") WHERE "job"."state" = 'running';--> statement-breakpoint
CREATE INDEX "job_finished_at_idx" ON "job" USING btree ("finished_at") WHERE "job"."finished_at" is not null;