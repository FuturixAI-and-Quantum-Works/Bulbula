/**
 * Creates `.env` from `.env.example` and fills in the secrets Bulbula needs.
 *
 * Run with `pnpm run setup`. Plain `pnpm setup` is pnpm's own built-in command, which
 * sets up pnpm itself and never reaches this script.
 *
 * Safe to run any number of times. A secret that already has a value is never
 * touched, because replacing CREDENTIAL_ENCRYPTION_KEY makes every stored provider
 * key unreadable and replacing BETTER_AUTH_SECRET signs everyone out.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { secretGenerators as generators } from "../docker/secrets.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const examplePath = `${root}.env.example`;
const envPath = `${root}.env`;

const created = !existsSync(envPath);
let text = readFileSync(created ? examplePath : envPath, "utf8");

const filled = [];
const kept = [];

// Commented out in the example because a Docker install takes them from PUBLIC_URL,
// but `pnpm dev` runs the engine on its own port and needs each one set.
const devAddresses = ["APP_URL", "PUBLIC_ENGINE_URL", "WEB_APP_ORIGIN"];
if (created) {
  for (const key of devAddresses) {
    text = text.replace(new RegExp(`^# (${key}=.*)$`, "m"), "$1");
  }
}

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
