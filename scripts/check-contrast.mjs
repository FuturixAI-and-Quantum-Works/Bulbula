/**
 * Resolves the theme's semantic tokens for each theme and asserts WCAG contrast
 * on every text, ink, and indicator pair the design system promises.
 *
 * Exists because a palette edit is the easiest way to quietly break accessibility:
 * lightening a muted step by two points reads as taste in review and fails a ratio
 * nobody measured. The pairs below are the ones components actually put together
 * (text on each surface, ink on each solid fill, a status color on its own tint),
 * so a failure here names a real combination that would ship.
 *
 * Reads `packages/ui/src/theme.css` directly. Colors are OKLCH; each is converted
 * to sRGB and then to relative luminance as WCAG defines it. A color with alpha is
 * composited over the backdrop it sits on, in sRGB, which is how a browser blends.
 *
 * Thresholds: 4.5:1 for text, 3:1 for non-text indicators and focus rings.
 * Disabled text is exempt, as WCAG allows.
 */
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../packages/ui/src/theme.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations inside the first block whose opener is exactly `selector`. */
function declarations(selector) {
  const start = source.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`theme.css has no ${selector} block`);
  let depth = 0;
  let end = start;
  for (let i = source.indexOf("{", start); i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") depth -= 1;
    if (depth === 0) {
      end = i;
      break;
    }
  }
  const body = source.slice(source.indexOf("{", start) + 1, end);
  return new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const ramps = declarations("@theme");
const light = new Map([...ramps, ...declarations(":root")]);
const dark = new Map([...light, ...declarations(".dark")]);
const highContrast = new Map([...light, ...declarations(".high-contrast")]);

function resolve(tokens, name) {
  let value = tokens.get(name);
  if (value === undefined) throw new Error(`${name} is not declared`);
  for (let hops = 0; hops < 8; hops += 1) {
    const ref = value.match(/^var\((--[\w-]+)\)$/);
    if (ref === null) return value;
    value = tokens.get(ref[1]);
    if (value === undefined) throw new Error(`${name} resolves through undeclared ${ref[1]}`);
  }
  throw new Error(`${name} is not resolvable in 8 hops`);
}

const linearize = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gammaEncode = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** `oklch(L% C H / A)` to sRGB in 0..1, clipped to gamut, plus alpha. */
function parseColor(value) {
  const match = value.match(/^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/);
  if (match === null) throw new Error(`cannot parse color ${value}`);
  const lightness = Number(match[1]) / 100;
  const chroma = Number(match[2]);
  const hue = (Number(match[3]) * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const rgb = linear.map((v) => Math.min(1, Math.max(0, gammaEncode(v))));
  return { rgb, alpha: match[4] === undefined ? 1 : Number(match[4]) };
}

function luminance([r, g, b]) {
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function ratio(foreground, background) {
  const [hi, lo] = [luminance(foreground), luminance(background)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Flattens a color onto an opaque backdrop. */
function over(color, backdrop) {
  return color.rgb.map((c, i) => c * color.alpha + backdrop[i] * (1 - color.alpha));
}

const TEXT = 4.5;
const NON_TEXT = 3;

/** Surfaces that body text sits directly on. */
const SURFACES = ["background", "background-sunken", "surface", "surface-raised"];

/**
 * `[foreground, background(s), minimum]`. A background wrapped in `over:` is a
 * translucent state layer, composited on the surface named after the colon.
 */
function pairs() {
  const list = [];
  for (const surface of SURFACES) {
    list.push(["foreground", surface, TEXT]);
    list.push(["muted-foreground", surface, TEXT]);
    list.push(["subtle-foreground", surface, TEXT]);
    list.push(["accent-foreground", surface, TEXT]);
    list.push(["voice-foreground", surface, TEXT]);
    list.push(["live-foreground", surface, TEXT]);
    list.push(["success-foreground", surface, TEXT]);
    list.push(["warning-foreground", surface, TEXT]);
    list.push(["danger-foreground", surface, TEXT]);
    list.push(["info-foreground", surface, TEXT]);
    list.push(["speaker-agent", surface, TEXT]);
    list.push(["speaker-user", surface, TEXT]);
    list.push(["speaker-system", surface, TEXT]);
    list.push(["link", surface, TEXT]);
    list.push(["link-hover", surface, TEXT]);
    list.push(["brand-foreground", surface, TEXT]);
    list.push(["ring", surface, NON_TEXT]);
    list.push(["live", surface, NON_TEXT]);
    list.push(["danger", surface, NON_TEXT]);
    list.push(["success", surface, NON_TEXT]);
  }
  // Marks that are bright by nature (saffron, amber) clear 3:1 on the canvas and on a
  // card, which is where the design system places them, and not on the grey wells.
  // The logo, the voice marks and the control border are held to those two grounds.
  for (const surface of ["background", "surface"]) {
    list.push(["logo-ink", surface, TEXT]);
    list.push(["logo-bubble", surface, NON_TEXT]);
    list.push(["voice", surface, NON_TEXT]);
    list.push(["talking", surface, NON_TEXT]);
    list.push(["listening", surface, NON_TEXT]);
    list.push(["thinking", surface, NON_TEXT]);
    list.push(["info", surface, NON_TEXT]);
    list.push(["warning", surface, NON_TEXT]);
    list.push(["border-strong", surface, NON_TEXT]);
    // Display numerals only, 24px and up, where WCAG asks 3:1 rather than 4.5:1.
    list.push(["accent-text", surface, NON_TEXT]);
  }
  for (const state of ["surface-hover", "surface-active", "surface-selected"]) {
    for (const base of ["background", "surface"]) {
      list.push(["foreground", `over:${state}:${base}`, TEXT]);
      list.push(["muted-foreground", `over:${state}:${base}`, TEXT]);
    }
  }
  for (const tone of [
    "accent",
    "voice",
    "live",
    "success",
    "warning",
    "danger",
    "info",
    "neutral",
  ]) {
    list.push([`${tone}-foreground`, `${tone}-subtle`, TEXT]);
  }
  list.push(["speaker-agent", "speaker-agent-subtle", TEXT]);
  list.push(["speaker-user", "speaker-user-subtle", TEXT]);
  list.push(["foreground-inverse", "surface-inverse", TEXT]);
  for (const tone of ["accent", "voice", "danger", "success", "warning", "info", "neutral"]) {
    list.push([`on-${tone}`, `${tone}-solid`, TEXT]);
  }
  for (const tone of ["accent", "voice", "danger"]) {
    list.push([`on-${tone}`, `${tone}-solid-hover`, TEXT]);
  }
  return list;
}

let failures = 0;
for (const [name, tokens] of [
  ["light", light],
  ["dark", dark],
  ["high-contrast", highContrast],
]) {
  const color = (token) => parseColor(resolve(tokens, `--${token}`));
  const opaque = (token) => color(token).rgb;
  console.log(`\n${name}`);
  for (const [foreground, background, minimum] of pairs()) {
    let bg;
    if (background.startsWith("over:")) {
      const [, state, base] = background.split(":");
      bg = over(color(state), opaque(base));
    } else {
      bg = opaque(background);
    }
    // A translucent foreground would need compositing too; none is used as text.
    const value = ratio(opaque(foreground), bg);
    const ok = value >= minimum;
    if (!ok) failures += 1;
    console.log(
      `${ok ? "ok  " : "FAIL"} ${value.toFixed(2).padStart(5)}:1  need ${minimum}  ${foreground} on ${background}`,
    );
  }
}

console.log(
  failures === 0 ? "\ncheck:contrast ok" : `\ncheck:contrast FAILED: ${failures} pair(s)`,
);
process.exitCode = failures === 0 ? 0 : 1;
