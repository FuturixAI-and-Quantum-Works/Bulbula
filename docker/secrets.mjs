/**
 * The secrets Bulbula generates for itself, shared by `pnpm run setup` and the containers.
 *
 * One list, so a secret added for one way of running Bulbula is not missing from the
 * other. Each generator makes a value the app's own validation accepts.
 */
import { randomBytes } from "node:crypto";

export const secretGenerators = {
  BETTER_AUTH_SECRET: () => randomBytes(32).toString("base64url"),
  // credentials.ts decodes this as standard base64 and requires exactly 32 bytes.
  CREDENTIAL_ENCRYPTION_KEY: () => randomBytes(32).toString("base64"),
  ENGINE_INTERNAL_TOKEN: () => randomBytes(32).toString("base64url"),
  WEBHOOK_SIGNING_SECRET: () => randomBytes(32).toString("base64url"),
  // Also the bundled MinIO's root password.
  S3_SECRET_ACCESS_KEY: () => randomBytes(20).toString("hex"),
};

/**
 * The bundled Postgres's password, generated only where Bulbula creates the database
 * itself and nothing already depends on the old fixed password.
 */
export const postgresPasswordGenerator = {
  POSTGRES_PASSWORD: () => randomBytes(24).toString("hex"),
};
