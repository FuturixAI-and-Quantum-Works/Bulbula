ALTER TABLE "call" ADD COLUMN "recording_storage_key" text;--> statement-breakpoint
ALTER TABLE "call" ADD COLUMN "recording_bytes" bigint;--> statement-breakpoint
CREATE INDEX "call_recording_pending_idx" ON "call" USING btree ("ended_at") WHERE "call"."recording_url" is not null and "call"."recording_storage_key" is null;