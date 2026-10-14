-- Azure TTS was `azuretts` and Azure ASR `azure-speech`, so one Azure Speech key and
-- region had to be entered twice. Both kinds now use `azure-speech`.
--
-- Where a workspace already has an `azure-speech` row, that row holds the same key
-- and region fields, so the `azuretts` row is redundant and is dropped. Otherwise the
-- `azuretts` row is renamed. Deleting first keeps the rename clear of the
-- (workspace_id, provider) unique index. The ciphertext is not bound to the provider
-- id, so a renamed row still decrypts.
DELETE FROM "provider_credential" AS "tts" WHERE "tts"."provider" = 'azuretts' AND EXISTS (SELECT 1 FROM "provider_credential" AS "speech" WHERE "speech"."workspace_id" = "tts"."workspace_id" AND "speech"."provider" = 'azure-speech');--> statement-breakpoint
UPDATE "provider_credential" SET "provider" = 'azure-speech' WHERE "provider" = 'azuretts';--> statement-breakpoint
UPDATE "agent_version" SET "config" = jsonb_set("config", '{synthesizer,provider}', '"azure-speech"') WHERE "config" #>> '{synthesizer,provider}' = 'azuretts';
