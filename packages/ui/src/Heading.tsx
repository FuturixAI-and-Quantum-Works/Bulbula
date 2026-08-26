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
 * Larger sizes get tighter line height and negative tracking, because display
 * text set at body-copy metrics looks loose and unfinished.
 */

const heading = cva(
  [
    "m-0 font-sans text-foreground wrap-anywhere",
    // Avoid a heading breaking with one short word alone on the last line.
    "text-balance",
  ],
  {
    variants: {
      /**
       * Each `text-*` step carries the theme's own line height, which is already
       * correct for most heading sizes. Where it is not, the leading is pinned
       * to the step that holds the value this size wants: `--text-xl` carries
       * the 1.3 a heading needs and `--text-3xl` the 1.15 a display size needs.
       * The theme has no named `--leading-*` scale, and Tailwind's stock
       * `leading-snug` would quietly resolve to 1.375 rather than ours.
       */
      size: {
        sm: "text-lg leading-(--text-xl--line-height) tracking-normal",
        md: "text-xl tracking-tight",
        lg: "text-xl md:text-2xl tracking-tight",
        xl: "text-2xl md:text-3xl leading-(--text-3xl--line-height) tracking-tighter",
        display: "text-3xl md:text-4xl tracking-tighter",
      },
      weight: {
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
    defaultVariants: { weight: "semibold", tone: "default", truncate: false },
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
      className={cn(heading({ size: resolvedSize, weight, tone, truncate }), className)}
    >
      {children}
    </Element>
  );
}
