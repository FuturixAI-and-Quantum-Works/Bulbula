ALTER TABLE "tool" ADD COLUMN "secret_header_name" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN "secret_ciphertext" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN "secret_iv" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN "secret_auth_tag" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN "secret_wrapped_data_key" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN "secret_key_version" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN "secret_display_hint" text;