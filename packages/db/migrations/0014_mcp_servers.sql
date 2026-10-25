CREATE TABLE "mcp_server" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"auth_header_name" text,
	"auth_ciphertext" text,
	"auth_iv" text,
	"auth_tag" text,
	"auth_wrapped_data_key" text,
	"auth_key_version" text,
	"auth_display_hint" text,
	"tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tools_refreshed_at" timestamp with time zone,
	"last_error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_server" ADD CONSTRAINT "mcp_server_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_server_workspace_name_key" ON "mcp_server" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE INDEX "mcp_server_workspace_idx" ON "mcp_server" USING btree ("workspace_id");