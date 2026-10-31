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
  // The orb's painted layers and its per-state motion. A name missing from the theme
  // emits nothing: no body gradient leaves a transparent orb, and no ring animation
  // leaves the state ring at its resting opacity of zero.
  "bg-orb-body",
  "bg-orb-swirl-periwinkle",
  "bg-orb-swirl-gold",
  "bg-orb-shine",
  "animate-orb-breathe",
  "animate-orb-breathe-slow",
  "animate-orb-think",
  "animate-orb-talk",
  "animate-orb-swirl-a",
  "animate-orb-swirl-b",
  "animate-orb-swirl-a-fast",
  "animate-orb-swirl-b-fast",
  "animate-orb-ring-spin",
  "animate-orb-listen",
  "animate-orb-listen-late",
  "animate-orb-talk-ring",
  "animate-orb-talk-ring-late",
  // The shimmering text's sweep and its band; a missing name here emits no CSS and
  // leaves the text transparent, which is invisible text.
  "animate-text-shimmer",
  "bg-text-shimmer",
  "ease-spring",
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
  // The app shell's geometry. The two sidebar widths and the header height are
  // consumed as `var()` inside grid templates, and the header height also as a
  // `min-h-*` utility — a namespace slip on any of them collapses the sidebar
  // column to zero or drops the header's floor, both compiling clean.
  "min-h-header",
  "grid-rows-[var(--spacing-header)_minmax(0,1fr)]",
  "md:grid-cols-[var(--spacing-sidebar)_minmax(0,1fr)]",
  "md:grid-cols-[var(--spacing-sidebar-collapsed)_minmax(0,1fr)]",
  // The drawer's width, read through the shorthand `var()` form rather than
  // brackets. `w-(--spacing-sidebar)` and `w-[var(--spacing-sidebar)]` are not
  // interchangeable for every utility — `align-*` accepts only the bracket form —
  // so the form actually used is the one worth asserting.
  "w-(--spacing-sidebar)",
  // The page measure. `max-w-prose` would silently be Tailwind's hardcoded 65ch
  // rather than the theme's own, so `PageBody` reads the container token.
  "max-w-(--container-page)",
  // The nav item's marker rail, and the toast tone markers. `border-s-3` reads
  // `--border-width-marker`; without it the active nav item loses the non-color
  // half of its state.
  "border-s-3",
  // The drawer's motion. Logical-direction slides, so a right-to-left locale gets
  // the correct side without a second layout — and these come from
  // `tw-animate-css` rather than our theme, which is exactly why they are checked
  // here: a missing plugin import would leave the panel appearing instantly.
  "slide-in-from-start",
  "slide-out-to-start",
  // The drawer and dialog durations. `duration-slow` is the drawer's entrance and
  // `duration-exit-slow` its exit; both are `--transition-duration-*`, the
  // namespace that silently emits nothing when written as `--duration-*`.
  "duration-slow",
  "duration-exit-slow",
  "duration-exit-fast",
  // The categorical palette, used by the cost and latency breakdown bars and the
  // per-agent chart. Asserted because a `--series-*` name missing from
  // `@theme inline` emits no utility, and a breakdown bar whose segments have no
  // background is indistinguishable from one with no data.
  "bg-series-1",
  "bg-series-2",
  "bg-series-3",
  "bg-series-4",
  "bg-series-5",
  // The chart bar's own height, read from a custom property set per datum. The
  // shorthand `var()` form is the one the component writes, and the two forms are
  // not interchangeable across every utility.
  "h-(--voxai-bar-height)",
  // The scrolling transcript panel's height. A namespace slip here (`--size-*`
  // rather than `--spacing-*`) emits no utility, and the panel then takes its
  // content's full height and runs a long call's transcript down the whole page
  // instead of scrolling inside its card.
  "h-panel-scroll",
  // The voice call-to-action pair, the inverted save-bar plane, and the live
  // (teal) status family: each is a `--color-*` alias in
  // `@theme inline`, and a name missing there emits no utility.
  "bg-voice-solid",
  "bg-voice-solid-hover",
  "text-on-voice",
  "bg-voice-subtle",
  "text-voice-foreground",
  "bg-surface-inverse",
  "text-foreground-inverse",
  "bg-live",
  "bg-live-subtle",
  "text-live-foreground",
  "shadow-bar",
  // The type hierarchy. `text-title` and friends read `--text-*`; the weight and
  // tracking that make the large sizes editorial are separate namespaces.
  "text-display",
  "text-title",
  "text-section",
  "text-body",
  "text-caption",
  "font-light",
  "tracking-tightest",
  // The data face. If this resolves through an undeclared `var()` the whole
  // declaration is dropped and phone numbers render in the sans face.
  "font-mono",
  "font-sans",
  // The display serif and the roles that carry its weight and tracking. `font-display`
  // also sets the optical-size and SOFT axes; without them Fraunces renders in its
  // quirky default cut.
  "font-display",
  "text-stat",
  "text-button",
  "text-button-lg",
  "text-body-dense",
  "text-body-strong",
  "text-eyebrow",
  // The tactile pill edges and the pill radius. A missing name leaves a flat, square
  // button with no error.
  "rounded-pill",
  "shadow-button-primary",
  "shadow-button-secondary",
  "shadow-button-voice",
  "shadow-button-danger",
  // Brand ink, the logo's two fills and the aura's three pieces.
  "text-link",
  "text-link-hover",
  "fill-logo-ink",
  "fill-logo-bubble",
  "bg-aura",
  "blur-aura",
  "bg-aura-ground",
  "opacity-(--aura-opacity)",
  // The responsive grid's minimum column widths, read through `min(100%, var(...))`. A
  // namespace slip emits the class with an invalid `minmax()`, and the grid collapses
  // to one column with no error.
  "grid-cols-[repeat(auto-fit,minmax(min(100%,var(--spacing-column-xs)),1fr))]",
  "grid-cols-[repeat(auto-fit,minmax(min(100%,var(--spacing-column-lg)),1fr))]",
  // The toast's width, and the three utilities that have to beat Sonner's own unlayered
  // stylesheet: its transitions, its exit transition and the reduced-motion fade. Without
  // the `!` they emit but lose, and the toast animates over 400ms on Sonner's curve.
  "w-toast",
  "transition-[transform,opacity,height,box-shadow]!",
  "data-[removed=true]:duration-exit-normal!",
  "motion-reduce:transition-[opacity]!",
  // What holds a leaving toast still under reduced motion, front card and fanned-open stack.
  "motion-reduce:data-[removed=true]:data-[front=true]:[--y:translateY(0)]!",
  "motion-reduce:data-[removed=true]:data-[front=false]:data-[expanded=true]:[--y:translateY(calc(var(--lift)*var(--offset)))]!",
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
  "--spacing-column-lg",
  "--live",
  "--voice",
  "--surface-inverse",
  // The brand-ink and logo tokens, read by arbitrary values and by the Logo and
  // Aura primitives. A `:root` name missing here leaves their fill transparent.
  "--link",
  "--logo-ink",
  "--logo-bubble",
  "--aura-opacity",
  // The tactile pill edges are whole `box-shadow` values per theme, declared on
  // `:root` and `.dark` and read by `shadow-button-*` through `var()`. Absent, the
  // utility emits `box-shadow: var(--shadow-button-primary)` and the pill is flat.
  "--shadow-button-primary",
  "--shadow-button-secondary",
  "--shadow-button-voice",
  "--shadow-button-danger",
  // Declared by `@theme`, which only emits a variable something references. These
  // are what `font-sans` and `font-mono` resolve through; absent, both utilities
  // lose their family and inherit whatever is above them.
  "--font-sans",
  "--font-display",
  "--font-mono",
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
  /*
   * The selector may carry more than the class name before its block. A
   * direction-aware utility compiles to `.slide-in-from-start:dir(ltr) { ... }`,
   * and a variant to `.md\:grid-cols-... { ... }` inside a media query, so
   * demanding a `{` immediately after the name reports a false MISSING for a class
   * that is present and working. Verified against the compiled output: the drawer's
   * slide utilities emit exactly that `:dir()` form.
   *
   * Anything up to the opening brace is allowed except `{` and `}` themselves,
   * which keeps the match from running past the end of one rule into the next.
   */
  const match = unescaped.match(new RegExp(`\\.${escaped}[^{}]*\\{([^}]*)\\}`));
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
  // The `next/font` variables are declared on `<html>` at runtime, not by the theme.
  // Anything else under `--font-` must be declared here.
  if (
    ["--font-figtree", "--font-fraunces", "--font-geist-mono", "--font-devanagari"].includes(name)
  ) {
    continue;
  }
  if (!declared.has(name)) {
    console.log(`\nDANGLING VAR   ${name} referenced in theme.css, declared nowhere`);
    failures += 1;
  }
}

/**
 * The focus ring has to actually paint.
 *
 * Every interactive primitive pairs `outline-none` with
 * `focus-visible:outline-2`, and in Tailwind 4 that combination resolves
 * `outline-style` *through* `--tw-outline-style`, which `outline-none` has already
 * set to `none` on the element. The result is a focused control with a correct 2px
 * width, a correct ring color, and no visible ring — on all 17 focusable
 * primitives at once. Nothing about it is a build error and nothing about it is
 * visible in a screenshot of a component at rest.
 *
 * `theme.css` fixes it with an unlayered `*:focus-visible` rule, which is the only
 * thing that beats a utility. This asserts that rule survives, because deleting it
 * as "a stray global selector" would silently remove keyboard focus indication from
 * the entire product.
 */
const focusRingRule = /\*:focus-visible\s*\{[^}]*--tw-outline-style:\s*solid/.test(out);
console.log(
  focusRingRule
    ? "\nfocus ring               *:focus-visible restores --tw-outline-style"
    : "\nMISSING FOCUS RING       *:focus-visible must set --tw-outline-style: solid,\n" +
        "                         or `outline-none` leaves every focus ring invisible",
);
if (!focusRingRule) {
  failures += 1;
}

const orbKeyframes = [...out.matchAll(/@keyframes\s+(orb-[\w-]+)/g)].map((m) => m[1]);
console.log("\norb keyframes:", orbKeyframes.toSorted());
if (orbKeyframes.length !== 6) {
  console.log(`MISSING KEYFRAMES  expected 6, got ${orbKeyframes.length}`);
  failures += 1;
}

console.log(failures === 0 ? "\ncheck:theme ok" : `\ncheck:theme FAILED — ${failures} problem(s)`);
process.exitCode = failures === 0 ? 0 : 1;
