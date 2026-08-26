/**
 * Compiles the app's real stylesheet and asserts that every class and `:root`
 * variable the design system depends on actually emitted something.
 *
 * Exists because four separate Tailwind 4 failures compile clean and produce
 * nothing: a token in the wrong namespace, a `var()` naming something only
 * `@theme inline` declares, a `calc()` over an undeclared variable (which
 * invalidates the whole declaration), and a class assembled from a variable that
 * the scanner never sees literally. Reading theme.css cannot distinguish any of
 * them from a working setup.
 *
 * Compiles `apps/web/app/globals.css` rather than the theme alone, so the
 * `@source` directives scan the genuine component files. That makes this a check
 * on what the components will actually get.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// Resolved out of the pnpm store directly. Neither the root nor `apps/web` has
// `postcss` as a declared dependency (Next owns the pipeline), so a plain import
// finds nothing; the Tailwind plugin's own directory has both.
const PLUGIN_DIR = "../node_modules/.pnpm/@tailwindcss+postcss@4.3.3/node_modules/";
const require = createRequire(new URL(`${PLUGIN_DIR}index.js`, import.meta.url));
const postcss = require("postcss");
const tailwind = require("@tailwindcss/postcss");

/** Classes carrying a design value that a primitive would break without. */
const EXPECTED_CLASSES = [
  "w-orb-sm",
  "w-orb-md",
  "w-orb-lg",
  "shadow-orb-volume",
  "animate-orb-drift",
  "animate-orb-counter-drift",
  "animate-orb-breathe",
  "duration-instant",
  "duration-fast",
  "duration-normal",
  "mix-blend-screen",
  // The solid-fill pairs. Each fill has exactly one correct ink, and a missing
  // utility here means a control renders with no background or invisible text.
  "bg-accent-solid",
  "bg-accent-solid-hover",
  "bg-danger-solid",
  "bg-warning-solid",
  "bg-neutral-solid",
  "text-on-accent",
  "text-on-danger",
  "text-on-warning",
  "text-on-neutral",
  "size-icon-inline",
  "align-[var(--spacing-icon-baseline-shift)]",
  "min-h-touch",
  "min-w-touch",
  "max-w-form",
  "leading-snug",
  "text-2xs",
];

/**
 * `:root` names read through a bare `var()`, either in an arbitrary value or by
 * the canvas components through `getComputedStyle`. Only these are live at
 * runtime; the `--color-*` aliases in `@theme inline` are not.
 */
const EXPECTED_VARS = [
  "--specular",
  "--overlay",
  "--subtle-foreground",
  "--listening",
  "--thinking",
  "--talking",
  "--accent",
  "--meter-track",
  "--speaker-user",
  "--spacing-header",
];

const cssPath = new URL("../apps/web/app/globals.css", import.meta.url);
const result = await postcss([tailwind()]).process(readFileSync(cssPath, "utf8"), {
  from: cssPath.pathname,
});
const out = result.css;

let failures = 0;

/**
 * The emitted CSS with selector escapes removed.
 *
 * Tailwind escapes every character that is not selector-safe, so the class
 * `align-[var(--x)]` is emitted as `.align-\[var\(--x\)\]`. Matching the literal
 * class name against that fails, and the failure is a false MISSING. A checker
 * reporting problems that are not real is worse than no checker, because the next
 * person learns to ignore it. Stripping the backslashes lets the plain class name
 * match.
 */
const unescaped = out.replace(/\\/g, "");

for (const cls of EXPECTED_CLASSES) {
  const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = unescaped.match(new RegExp(`\\.${escaped}\\s*\\{([^}]*)\\}`));
  if (match === null) {
    console.log(`MISSING CLASS  ${cls}`);
    failures += 1;
  } else {
    console.log(`${cls.padEnd(28)} ${match[1].trim().replace(/\s+/g, " ").slice(0, 90)}`);
  }
}

console.log("");
for (const name of EXPECTED_VARS) {
  // A declaration, not a reference: `--color-specular: var(--specular)` inside
  // `@theme inline` is a reference and does not make `--color-specular` live.
  if (new RegExp(`${name}\\s*:\\s*[^;]*;`).test(out)) {
    console.log(`${name.padEnd(28)} declared`);
  } else {
    console.log(`MISSING VAR    ${name}`);
    failures += 1;
  }
}

// Every `var()` the theme references must resolve to something the theme also
// declares. This is what catches `--size-header` and `--spacing-4`, both of which
// silently invalidated the declaration that used them.
const declared = new Set([...out.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const themeSource = readFileSync(new URL("../packages/ui/src/theme.css", import.meta.url), "utf8");
for (const match of themeSource.matchAll(/var\((--[\w-]+)/g)) {
  const name = match[1];
  // Font variables come from `next/font` at runtime, not from the theme.
  if (name.startsWith("--font-")) continue;
  if (!declared.has(name)) {
    console.log(`\nDANGLING VAR   ${name} referenced in theme.css, declared nowhere`);
    failures += 1;
  }
}

const orbKeyframes = [...out.matchAll(/@keyframes\s+(orb-[\w-]+)/g)].map((m) => m[1]);
console.log("\norb keyframes:", orbKeyframes.toSorted());
if (orbKeyframes.length !== 3) {
  console.log(`MISSING KEYFRAMES  expected 3, got ${orbKeyframes.length}`);
  failures += 1;
}

console.log(failures === 0 ? "\ncheck:theme ok" : `\ncheck:theme FAILED — ${failures} problem(s)`);
process.exitCode = failures === 0 ? 0 : 1;
