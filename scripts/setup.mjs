/**
 * Creates `.env` from `.env.example` and fills in the secrets Bulbula needs.
 *
 * Run with `pnpm setup`.
 *
 * Safe to run any number of times. A secret that already has a value is never
 * touched, because replacing CREDENTIAL_ENCRYPTION_KEY makes every stored provider
 * key unreadable and replacing BETTER_AUTH_SECRET signs everyone out.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const examplePath = `${root}.env.example`;
const envPath = `${root}.env`;

const generators = {
  BETTER_AUTH_SECRET: () => randomBytes(32).toString("base64url"),
  // credentials.ts decodes this as standard base64 and requires exactly 32 bytes.
  CREDENTIAL_ENCRYPTION_KEY: () => randomBytes(32).toString("base64"),
  ENGINE_INTERNAL_TOKEN: () => randomBytes(32).toString("base64url"),
  WEBHOOK_SIGNING_SECRET: () => randomBytes(32).toString("base64url"),
  S3_SECRET_ACCESS_KEY: () => randomBytes(20).toString("hex"),
};

const created = !existsSync(envPath);
let text = readFileSync(created ? examplePath : envPath, "utf8");

const filled = [];
const kept = [];

for (const [key, generate] of Object.entries(generators)) {
  const line = new RegExp(`^${key}=(.*)$`, "m");
  const match = line.exec(text);
  if (match !== null && match[1].trim() !== "") {
    kept.push(key);
    continue;
  }
  const assignment = `${key}=${generate()}`;
  text =
    match === null
      ? `${text.replace(/\n*$/, "\n")}${assignment}\n`
      : text.replace(line, () => assignment);
  filled.push(key);
}

if (created || filled.length > 0) {
  writeFileSync(envPath, text, { mode: 0o600 });
}

console.log(created ? "Created .env from .env.example." : "Found an existing .env.");
for (const key of filled) console.log(`  generated ${key}`);
for (const key of kept) console.log(`  kept      ${key} (already set)`);
console.log(
  filled.length === 0 && !created
    ? "Nothing to change."
    : "Back up CREDENTIAL_ENCRYPTION_KEY somewhere outside this machine.",
);
