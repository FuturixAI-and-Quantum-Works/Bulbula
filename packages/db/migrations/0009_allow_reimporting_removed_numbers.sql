DROP INDEX "phone_number_e164_key";--> statement-breakpoint
ALTER TABLE "phone_number" ALTER COLUMN "country" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "phone_number_e164_active_key" ON "phone_number" USING btree ("e164") WHERE "phone_number"."released_at" is null;