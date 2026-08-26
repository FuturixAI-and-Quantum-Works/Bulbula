/**
 * The patterns that identify a hardcoded design value inside a Tailwind class
 * string.
 *
 * Kept in one file so the rule and its tests read the same definitions, and so
 * adding an escape hatch is a deliberate edit here rather than a regex tweak
 * buried in a visitor.
 */

/**
 * Tailwind's arbitrary-value syntax: anything in square brackets after a utility
 * prefix, such as `p-[13px]`, `bg-[#0d9488]`, or `text-[1.375rem]`.
 *
 * This is the whole point of the rule. Tailwind's own scale is fine, because
 * every step in it maps to a `@theme` token. Arbitrary values bypass the scale
 * entirely, which is how a codebase ends up with fourteen slightly different
 * greys.
 */
const ARBITRARY_VALUE = /(^|[\s:])[a-z-]+-\[(?<value>[^\]]+)\]/g;

/** A literal color: hex, rgb(), hsl(), oklch(), or a CSS named color. */
const LITERAL_COLOR =
  /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\s*\(/;

/** A literal length: any number followed by a CSS length or angle unit. */
const LITERAL_LENGTH =
  /(?:^|[^a-zA-Z0-9_-])-?\d*\.?\d+(?:px|rem|em|vh|vw|vmin|vmax|pt|cm|mm|in|deg)\b/;

/** A literal time, which is a motion value and belongs to the duration scale. */
const LITERAL_TIME = /(?:^|[^a-zA-Z0-9_-])-?\d*\.?\d+m?s\b/;

/**
 * A reference to a theme token, which is exactly what the rule wants to see.
 * `bg-[var(--color-accent)]` and `w-[calc(var(--sidebar)-var(--gutter))]` are
 * both reading the scale rather than escaping it.
 *
 * A `calc()` is only allowed when it contains no literal of its own, so
 * `calc(100% - 13px)` is still a violation. That check lives in `isTokenRef`
 * rather than in this pattern.
 */
const TOKEN_REFERENCE = /^(?:var\(--|(?:calc|min|max|clamp)\()/;

export type TokenViolation = {
  /** The offending arbitrary value, without its brackets. */
  readonly value: string;
  /** Which kind of design value it is, for the error message. */
  readonly kind: "color" | "length" | "time" | "unknown";
};

/**
 * Finds hardcoded design values in a class string.
 *
 * Returns every violation rather than the first, so one lint pass reports the
 * whole line instead of making the author re-run after each fix.
 */
export function findTokenViolations(classString: string): TokenViolation[] {
  const violations: TokenViolation[] = [];

  // A literal color written outside bracket syntax is still a violation, and is
  // the single most common one: someone pasting `style={{ color: "#0d9488" }}`
  // or writing a raw hex in a `cn()` call.
  ARBITRARY_VALUE.lastIndex = 0;

  let match = ARBITRARY_VALUE.exec(classString);
  while (match !== null) {
    const value = match.groups?.value;
    if (value !== undefined && !isStructural(value)) {
      const kind = classifyValue(value);
      if (kind !== null) {
        violations.push({ value, kind });
      }
    }
    match = ARBITRARY_VALUE.exec(classString);
  }

  return violations;
}

/**
 * Layout mechanics and structural values, which carry no design decision.
 *
 * Deliberately does not include a catch-all for anything starting with `#`. An
 * earlier version did, to allow arbitrary variants, and it silently let every
 * hex color through: `bg-[#0d9488]` starts with `#` too. Variants are handled by
 * `isVariantSelector` below, which requires a following character that a color
 * cannot have.
 */
const STRUCTURAL_VALUE = [
  // Viewport, percentage, and fraction units are relative to something the
  // design system does not own.
  /^-?\d*\.?\d+(?:%|dvh|dvw|svh|svw|lvh|lvw|vh|vw|fr)$/,
  // Unitless numbers: z-index steps, line clamps, flex, opacity, grid spans.
  /^-?\d*\.?\d+$/,
  // Grid and flex templates, which are structure rather than spacing.
  /^(?:repeat|minmax|subgrid|fit-content)\(/,
  /^(?:auto|auto-fit|auto-fill|subgrid|masonry)$/,
  // Keywords.
  /^(?:none|full|screen|min|max|fit|inherit|initial|unset|revert|currentColor|transparent)$/i,
  // Aspect ratios.
  /^\d+\s*\/\s*\d+$/,
  // A URL, which is an asset reference.
  /^url\(/,
] as const;

/**
 * An arbitrary variant's selector or at-rule rather than a value: `[&_svg]`,
 * `[@supports(display:grid)]`, `[data-state=open]`.
 *
 * Each pattern requires a character after the sigil that a CSS value cannot
 * have, which is what keeps `#0d9488` from matching as an id selector. A real id
 * selector is followed by a letter, underscore, or dash; a hex color is followed
 * by a digit or a letter in `a-f` and then nothing but hex digits.
 */
const VARIANT_SELECTOR = [
  // Descendant, child, sibling, and universal combinators.
  /^[&>~+*]/,
  // An at-rule, e.g. `[@media(min-width:40rem)]`.
  /^@/,
  // A pseudo-class or pseudo-element.
  /^::?[a-z-]/i,
  // An attribute selector.
  /^\[/,
  // A data or aria attribute, with or without a value.
  /^(?:data|aria)-[a-z-]/i,
  // A class selector, which cannot be confused with a value.
  /^\.[a-z_-]/i,
  // An id selector. Requires a non-hex-digit early, or a length that no hex
  // color has, so it cannot swallow `#0d9488` or `#fff`.
  /^#(?:[0-9a-f]*[g-z_-]|[0-9a-f]{1,2}$|[0-9a-f]{5}$|[0-9a-f]{7}$|[0-9a-f]{9,})/i,
] as const;

/** Whether a value is an arbitrary *variant* rather than an arbitrary value. */
export function isVariantSelector(value: string): boolean {
  const trimmed = value.trim();
  return VARIANT_SELECTOR.some((pattern) => pattern.test(trimmed));
}

/**
 * Whether a value only reads theme tokens.
 *
 * A `calc()` over variables passes; one containing a literal of its own does not,
 * because `calc(100% - 13px)` is still an off-scale spacing decision.
 */
export function isTokenRef(value: string): boolean {
  const trimmed = value.trim();
  if (!TOKEN_REFERENCE.test(trimmed)) return false;
  return classifyValue(trimmed) === null;
}

/** Whether a value is layout mechanics rather than a design decision. */
export function isStructural(value: string): boolean {
  const trimmed = value.trim();
  if (isTokenRef(trimmed)) return true;
  if (isVariantSelector(trimmed)) return true;
  return STRUCTURAL_VALUE.some((pattern) => pattern.test(trimmed));
}

/**
 * What kind of design value this is, or null when it carries no design decision
 * we can identify. Returning null rather than "unknown" for unrecognised values
 * keeps the rule from flagging things it does not understand, which is the
 * difference between a rule people keep and a rule people disable.
 */
export function classifyValue(value: string): TokenViolation["kind"] | null {
  if (LITERAL_COLOR.test(value)) return "color";
  if (LITERAL_LENGTH.test(value)) return "length";
  if (LITERAL_TIME.test(value)) return "time";
  return null;
}

/** Finds a raw literal color anywhere in a string, including outside brackets. */
export function findLiteralColor(text: string): string | null {
  const match = LITERAL_COLOR.exec(text);
  return match === null ? null : match[0];
}
