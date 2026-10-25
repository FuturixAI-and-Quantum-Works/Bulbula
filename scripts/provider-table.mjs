/**
 * Writes the README's supported-providers table from the code.
 *
 * A provider counts as supported only when it has an adapter in
 * `packages/providers`. The catalogue in `packages/core` lists more, and those
 * appear as planned. Generating the table keeps the README from claiming a
 * provider that cannot run a call.
 *
 *   pnpm docs:providers          rewrite the table in README.md
 *   pnpm docs:providers --check  fail if README.md is out of date
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import { providers } from "../packages/core/src/provider-registry.ts";
import {
  calendarAdapters,
  knowledgeStoreAdapters,
  llmAdapters,
  synthesizerAdapters,
  telephonyAdapters,
  transcriberAdapters,
  webSearchAdapters,
} from "../packages/providers/src/index.ts";

const kinds = [
  { kind: "stt", label: "Speech-to-text", adapters: transcriberAdapters },
  { kind: "llm", label: "Language model", adapters: llmAdapters },
  { kind: "tts", label: "Text-to-speech", adapters: synthesizerAdapters },
  { kind: "telephony", label: "Telephony", adapters: telephonyAdapters },
  { kind: "knowledge", label: "Knowledge base storage", adapters: knowledgeStoreAdapters },
  { kind: "search", label: "Web search", adapters: webSearchAdapters },
  { kind: "calendar", label: "Calendar", adapters: calendarAdapters },
];

const names = (list) => list.map((provider) => provider.name).join(", ") || "None";

const rows = kinds.map(({ kind, label, adapters }) => {
  const catalogue = providers[kind];
  const runnable = catalogue.filter((provider) => Object.hasOwn(adapters, provider.id));
  const planned = catalogue.filter((provider) => !Object.hasOwn(adapters, provider.id));
  return `| ${label} | ${names(runnable)} | ${names(planned)} |`;
});

const table = ["| Kind | Works today | Planned |", "| --- | --- | --- |", ...rows].join("\n");

const start = "<!-- providers:start -->";
const end = "<!-- providers:end -->";
const readmePath = fileURLToPath(new URL("../README.md", import.meta.url));
const readme = readFileSync(readmePath, "utf8");
const pattern = new RegExp(`${start}[\\s\\S]*?${end}`);
if (!pattern.test(readme)) {
  console.error(`README.md has no ${start} ... ${end} block.`);
  process.exit(1);
}
// Formatted with the repo's Prettier config, so `pnpm format` and this script
// agree on the column padding.
const next = await prettier.format(
  readme.replace(pattern, () => `${start}\n\n${table}\n\n${end}`),
  { ...(await prettier.resolveConfig(readmePath)), filepath: readmePath },
);

if (process.argv.includes("--check")) {
  if (next !== readme) {
    console.error("README.md's provider table is out of date. Run `pnpm docs:providers`.");
    process.exit(1);
  }
  console.log("README.md's provider table matches the adapter registries.");
} else {
  writeFileSync(readmePath, next);
  console.log("Wrote the provider table to README.md.");
}
