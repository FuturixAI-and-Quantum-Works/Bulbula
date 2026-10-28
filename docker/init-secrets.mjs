/**
 * Creates the secrets file a container reads on start, generating what is missing.
 *
 *   node docker/init-secrets.mjs <file> [--postgres] [--owner <uid>:<gid>]
 *
 * Runs on every start and is safe to: a secret already in the file is never replaced,
 * because a new CREDENTIAL_ENCRYPTION_KEY makes every stored provider key unreadable and
 * a new BETTER_AUTH_SECRET signs everyone out. A value set in the environment is left
 * out of the file, since the environment wins anyway and a copy would only go stale.
 *
 * Exists so `docker compose up` and `docker run` work on a machine with no Node and no
 * setup step: the first start makes the secrets, and every later one reuses them.
 */
import { chownSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { postgresPasswordGenerator, secretGenerators } from "./secrets.mjs";

const args = process.argv.slice(2);
const file = args[0];
if (file === undefined || file.startsWith("--")) {
  console.error("usage: init-secrets.mjs <file> [--postgres] [--owner <uid>:<gid>]");
  process.exit(2);
}
const ownerIndex = args.indexOf("--owner");
const owner = ownerIndex === -1 ? undefined : args[ownerIndex + 1];

const generators = args.includes("--postgres")
  ? { ...secretGenerators, ...postgresPasswordGenerator }
  : secretGenerators;

const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
const present = new Set(
  lines.map((line) => line.split("=", 1)[0]).filter((key) => key !== undefined && key !== ""),
);

const added = [];
for (const [key, generate] of Object.entries(generators)) {
  if (present.has(key)) continue;
  const fromEnvironment = process.env[key];
  if (fromEnvironment !== undefined && fromEnvironment !== "") continue;
  lines.push(`${key}=${generate()}`);
  added.push(key);
}

if (added.length > 0 || !existsSync(file)) {
  const text = `${lines.filter((line) => line !== "").join("\n")}\n`;
  writeFileSync(file, text, { mode: 0o600 });
}
if (owner !== undefined) {
  const [uid, gid] = owner.split(":").map(Number);
  chownSync(file, uid, gid ?? uid);
}

if (added.length > 0) {
  console.log(`Generated ${added.join(", ")} in ${file}.`);
  console.log(
    "Back up CREDENTIAL_ENCRYPTION_KEY from that file: without it no stored provider key can be read.",
  );
}
