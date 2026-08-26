/**
 * Compiles a file through the app's real StyleX Babel config and reports whether
 * it survives.
 *
 * Exists because `tsc` does not run the StyleX plugin, so a style can type-check
 * cleanly and still fail the build (or silently emit no CSS). `next build`
 * catches it, but only reports one file at a time and takes seconds per run.
 *
 * The mistake it exists to catch: StyleX accepts a media query or pseudo-class
 * only as the value of a property, never as a block of properties. Writing
 * `{ [media.belowSm]: { top: 0 } }` type-checks fine and fails the build with
 * "Invalid pseudo or at-rule". The correct form is
 * `{ top: { default: "50%", [media.belowSm]: 0 } }`.
 *
 * Usage: `pnpm check:stylex`, or `node scripts/check-stylex.mjs <file> [...files]`
 */
import { transformSync } from "@babel/core";
import { globSync } from "node:fs";
import { readFileSync } from "node:fs";

const config = (await import("../apps/web/babel.config.js")).default;

// Globs are expanded here rather than by the shell, because an npm script's
// arguments arrive unexpanded and a caller passing a quoted pattern is the
// normal case.
const patterns = process.argv.slice(2);
const files = patterns.flatMap((pattern) =>
  pattern.includes("*") ? globSync(pattern).toSorted() : [pattern],
);

if (files.length === 0) {
  process.stdout.write("no files matched\n");
  process.exit(1);
}

let failed = 0;

for (const file of files) {
  try {
    transformSync(readFileSync(file, "utf8"), {
      filename: file,
      // Only the StyleX plugin. `next/babel` needs the Next runtime present and
      // is irrelevant to whether a style definition is valid.
      plugins: config.plugins,
      parserOpts: { plugins: ["typescript", "jsx"] },
      configFile: false,
      babelrc: false,
    });
    process.stdout.write(`ok    ${file}\n`);
  } catch (error) {
    failed += 1;
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    process.stdout.write(`FAIL  ${file}\n      ${message}\n`);
  }
}

process.exit(failed === 0 ? 0 : 1);
