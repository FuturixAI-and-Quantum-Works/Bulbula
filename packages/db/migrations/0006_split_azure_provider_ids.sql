-- `azure` named both Azure Speech (stt) and Azure OpenAI (llm), and credentials are
-- stored one row per provider id, so the two shared a row and one resource's key
-- overwrote the other's. Each now has its own id.
--
-- A shared row is renamed by its `kind`, which records the kind saved last. Its
-- `apiKey` belongs to that kind, since the earlier one was overwritten, so the row
-- follows the key.
UPDATE "provider_credential" SET "provider" = 'azure-openai' WHERE "provider" = 'azure' AND "kind" = 'llm';--> statement-breakpoint
UPDATE "provider_credential" SET "provider" = 'azure-speech' WHERE "provider" = 'azure' AND "kind" = 'stt';--> statement-breakpoint
UPDATE "agent_version" SET "config" = jsonb_set("config", '{llm,provider}', '"azure-openai"') WHERE "config" #>> '{llm,provider}' = 'azure';--> statement-breakpoint
UPDATE "agent_version" SET "config" = jsonb_set("config", '{transcriber,provider}', '"azure-speech"') WHERE "config" #>> '{transcriber,provider}' = 'azure';
