CREATE TABLE "mcp_oauth_flow" (
	"state" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"server_id" uuid,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"auth_tag" text NOT NULL,
	"wrapped_data_key" text NOT NULL,
	"key_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "auth_kind" text DEFAULT 'header' NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "oauth_ciphertext" text;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "oauth_iv" text;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "oauth_auth_tag" text;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "oauth_wrapped_data_key" text;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "oauth_key_version" text;--> statement-breakpoint
ALTER TABLE "mcp_server" ADD COLUMN "oauth_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mcp_oauth_flow" ADD CONSTRAINT "mcp_oauth_flow_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_flow" ADD CONSTRAINT "mcp_oauth_flow_server_id_mcp_server_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."mcp_server"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_oauth_flow_workspace_idx" ON "mcp_oauth_flow" USING btree ("workspace_id");