import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * Headings. The only primitive that renders `h1` through `h6`.
 *
 * `level` and `size` are separate props, which matters for accessibility: the
 * heading level has to follow the document outline so a screen reader can
 * navigate by structure, while the visual size follows the layout. A subsection
 * heading that needs to look small is still an `h3`, and a page title inside a
 * dialog is still visually large even though it may be an `h2`.
 *
 * The three largest sizes are the soft display serif (`font-display`), whose roles
 * carry their own light weight and negative tracking, because display text set at
 * body-copy metrics looks loose and unfinished. A page title is 32px at weight 380:
 * size and face alone mark it. `md` and `sm` stay in the interface sans.
 */

const heading = cva(
  [
    "m-0 text-foreground wrap-anywhere",
    // Avoid a heading breaking with one short word alone on the last line.
    "text-balance",
  ],
  {
    variants: {
      /**
       * The five steps map onto the theme's type roles. Each `text-*` role carries
       * its own line height, weight and tracking, so the look tightens as the size
       * grows without a per-size override.
       *
       * - `sm`      a card title in the sans
       * - `md`      a subsection in the sans
       * - `lg`      a card or section heading (`text-section`)
       * - `xl`      a page title (`text-title`), light and editorial
       * - `display` a hero line (`text-display`), one per screen
       */
      size: {
        sm: "font-sans text-body-strong",
        md: "font-sans text-lg font-medium tracking-normal",
        lg: "font-display text-section",
        xl: "font-display text-title",
        display: "font-display text-display",
      },
      weight: {
        light: "font-light",
        regular: "font-normal",
        medium: "font-medium",
        semibold: "font-semibold",
        bold: "font-bold",
      },
      tone: {
        default: "text-foreground",
        muted: "text-muted-foreground",
        inherit: "text-inherit",
      },
      truncate: {
        true: "truncate",
        false: "",
      },
    },
    defaultVariants: { tone: "default", truncate: false },
  },
);

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;
export type HeadingSize = NonNullable<VariantProps<typeof heading>["size"]>;
export type HeadingWeight = NonNullable<VariantProps<typeof heading>["weight"]>;
export type HeadingTone = NonNullable<VariantProps<typeof heading>["tone"]>;

/**
 * Default visual size per level, so `<Heading level={2}>` looks right without
 * a size prop. Override `size` when the layout needs something else, and the
 * document outline stays intact either way.
 */
const defaultSizeForLevel = {
  1: "xl",
  2: "lg",
  3: "md",
  4: "sm",
  5: "sm",
  6: "sm",
} satisfies Record<HeadingLevel, HeadingSize>;

export type HeadingProps = Omit<
  React.HTMLAttributes<HTMLHeadingElement>,
  "className" | "color" | "children"
> &
  Omit<VariantProps<typeof heading>, "size"> & {
    /** Document outline position. Pick this from the page structure, not the look. */
    level: HeadingLevel;
    /** Visual size. Defaults to the conventional size for the level. */
    size?: HeadingSize;
    children: React.ReactNode;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Heading({
  level,
  size,
  weight,
  tone,
  truncate,
  className,
  children,
  ...rest
}: HeadingProps) {
  const Element = `h${level}` as const;
  const resolvedSize = size ?? defaultSizeForLevel[level];

  return (
    <Element
      {...rest}
      // No default weight: each size's role carries its own, and an explicit `weight`
      // overrides it.
      className={cn(heading({ size: resolvedSize, weight, tone, truncate }), className)}
    >
      {children}
    </Element>
  );
}
