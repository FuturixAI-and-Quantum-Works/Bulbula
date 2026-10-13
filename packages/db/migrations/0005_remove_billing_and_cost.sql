DROP TABLE "ledger_entry" CASCADE;--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "balance_micros";--> statement-breakpoint
ALTER TABLE "workspace" DROP COLUMN "balance_floor_micros";--> statement-breakpoint
ALTER TABLE "call" DROP COLUMN "cost_transcriber_micros";--> statement-breakpoint
ALTER TABLE "call" DROP COLUMN "cost_llm_micros";--> statement-breakpoint
ALTER TABLE "call" DROP COLUMN "cost_synthesizer_micros";--> statement-breakpoint
ALTER TABLE "call" DROP COLUMN "cost_telephony_micros";--> statement-breakpoint
ALTER TABLE "call" DROP COLUMN "cost_platform_micros";--> statement-breakpoint
ALTER TABLE "daily_usage" DROP COLUMN "total_cost_micros";--> statement-breakpoint
UPDATE "call" SET "hangup_reason" = 'unknown' WHERE "hangup_reason" = 'balance_exhausted';