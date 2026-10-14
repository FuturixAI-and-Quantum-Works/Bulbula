ALTER TABLE "knowledge_base" ADD COLUMN "backend" text DEFAULT 'builtin' NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_base" ADD COLUMN "backend_settings" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge_base" ADD CONSTRAINT "knowledge_base_backend_check" CHECK ("knowledge_base"."backend" in ('builtin', 'cloudflare-ai-search', 'supermemory', 'mem0'));