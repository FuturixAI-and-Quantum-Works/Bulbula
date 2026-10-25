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
 * text set at body-copy metrics looks loose and unfinished. A page title is 24px in
 * regular weight, as in the ElevenLabs app: size alone marks it, and the content
 * starts near the top. `lg` and `md` are medium, and only `sm` (a card title) holds
 * semibold.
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
       * The five steps map onto the theme's type roles. Each `text-*` step carries
       * its own line height, so the leading tightens as the size grows without a
       * per-size override.
       *
       * - `sm`      a card title
       * - `md`      a subsection
       * - `lg`      a section heading (`text-section`)
       * - `xl`      a page title (`text-title`), light and editorial
       * - `display` a hero line (`text-display`)
       */
      size: {
        sm: "text-lg leading-(--text-xl--line-height) tracking-normal",
        md: "text-xl tracking-tight",
        // One size at every width: at a working tool's scale a 24px title already
        // fits a phone, so the old step up at `md` is gone.
        lg: "text-section tracking-tight",
        xl: "text-title tracking-tight",
        display: "text-display tracking-tight",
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

const defaultWeightForSize = {
  sm: "semibold",
  md: "medium",
  lg: "medium",
  xl: "regular",
  display: "regular",
} satisfies Record<HeadingSize, HeadingWeight>;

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
      className={cn(
        heading({
          size: resolvedSize,
          weight: weight ?? defaultWeightForSize[resolvedSize],
          tone,
          truncate,
        }),
        className,
      )}
    >
      {children}
    </Element>
  );
}
