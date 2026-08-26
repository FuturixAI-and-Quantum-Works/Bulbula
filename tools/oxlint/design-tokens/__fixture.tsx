/**
 * Fixture proving the design-token rules fire and do not over-fire.
 *
 * Not a test file in the usual sense: it is checked by running oxlint over it and
 * comparing the reported lines against the expectations below. That is the only
 * way to verify an oxlint plugin actually loaded, since a plugin that fails to
 * load reports nothing and looks identical to a clean pass.
 *
 * Run it with `pnpm check:tokens`.
 */

/* --- should FAIL --- */

export const badColorClass = "bg-[#0d9488] text-white";
export const badLengthClass = "p-[13px] rounded-lg";
export const badRemClass = "text-[1.375rem]";
export const badDurationClass = "transition duration-[420ms]";
export const badMultiple = "mt-[7px] bg-[rgb(13,148,136)] gap-[0.5rem]";

export function BadInlineColor() {
  return <div style={{ color: "#0d9488" }} />;
}

export function BadInlineLength() {
  return <div style={{ padding: "13px", marginTop: 7 }} />;
}

export function BadInlineDuration() {
  return <div style={{ transitionDuration: "420ms" }} />;
}

/* --- should PASS --- */

/** Theme scale steps. Every one maps to a `@theme` token. */
export const goodScale = "bg-accent text-accent-foreground p-4 rounded-lg duration-fast gap-2";

/** Reading a token through a variable, which is the point of the system. */
export const goodVar = "w-[var(--sidebar-width)] bg-[var(--color-accent)]";

/** Layout mechanics with no design-system equivalent. */
export const goodStructural =
  "grid-cols-[repeat(auto-fit,minmax(0,1fr))] w-[100dvh] aspect-[16/9] z-[60] basis-[0]";

/** An arbitrary variant is a selector, not a value. */
export const goodVariant = "[&_svg]:size-4 [&>*]:shrink-0 data-[state=open]:rotate-180";

/** A computed value, which is what `style` legitimately remains for. */
export function GoodComputedStyle({ level }: { level: number }) {
  return <div style={{ width: `${level * 100}%` }} />;
}

/** Unitless numbers in a `style` prop, which carry no length decision. */
export function GoodUnitlessStyle() {
  return <div style={{ opacity: 0.5, zIndex: 10, flexGrow: 1, lineHeight: 1.5 }} />;
}

/** A token reference in a computed style. */
export function GoodVarStyle() {
  return <div style={{ color: "var(--color-accent)" }} />;
}
