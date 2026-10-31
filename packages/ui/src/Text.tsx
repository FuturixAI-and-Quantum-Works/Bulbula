import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";

/**
 * All body text. The only primitive allowed to render `<p>` or `<span>` for
 * prose, which is what keeps font sizes and colors out of feature files.
 *
 * `tone` and `size` are separate axes on purpose. "Muted" is a semantic role
 * that reads differently at 12px than at 16px, and collapsing the two into a
 * single `variant="caption"` prop means every new combination needs a new
 * variant name.
 */

const text = cva(
  [
    "m-0 font-sans",
    // Long agent IDs, phone numbers, and URLs appear throughout this product
    // and will otherwise push a flex parent wider than the viewport.
    "wrap-anywhere",
  ],
  {
    variants: {
      // Each `text-*` step carries its own line height from the theme, so the
      // inverse relationship between size and leading comes for free: 12px
      // caption text sits on 16px while 16px body text relaxes to 24px.
      size: {
        xxs: "text-2xs",
        xs: "text-xs",
        sm: "text-sm",
        md: "text-base",
        lg: "text-lg",
        /** A headline figure: the display serif at 40px with lining figures. For a number, not prose. */
        figure: "font-display text-stat",
        /** A phone number, duration or id in a row: 13px on 20px. The default size for `mono`. */
        data: "text-mono-data",
        /**
         * Devanagari body text: 14px on a 24px line, because the headline stroke and
         * matras clip on the Latin 22px line. The default size when `lang` is Hindi.
         */
        hindi: "text-body-hi",
      },
      weight: {
        regular: "font-normal",
        medium: "font-medium",
        semibold: "font-semibold",
      },
      tone: {
        default: "text-foreground",
        muted: "text-muted-foreground",
        subtle: "text-subtle-foreground",
        accent: "text-accent-foreground",
        /** A line the agent will speak: a greeting, a sample. Saffron means voice. */
        voice: "text-voice-foreground",
        success: "text-success-foreground",
        /**
         * A call in progress, such as its running time: the teal that `Status` and a live
         * row share.
         */
        live: "text-live-foreground",
        warning: "text-warning-foreground",
        danger: "text-danger-foreground",
        /**
         * Text on an accent-filled surface. Named for the fill it belongs on
         * rather than the generic "solid", because the correct ink differs per
         * tone: white on teal, dark on amber. Use `inherit` inside a `Badge` or
         * `Button`, which already set the right ink for their own fill.
         */
        onAccent: "text-on-accent",
        /** Inherit from the parent, for text inside an already-colored surface. */
        inherit: "text-inherit",
        /** Secondary text on the inverted surface, such as the save bar's list of what changed. */
        onInverseMuted: "text-foreground-inverse/75",
      },
      /**
       * Long-form reading. Caps the measure so lines stay scannable.
       *
       * The measure reads `--container-prose` explicitly rather than using
       * `max-w-prose`, which compiles to a hardcoded 65ch and ignores the
       * theme's own 68ch.
       */
      prose: {
        true: "leading-relaxed max-w-(--container-prose)",
        false: "",
      },
      /**
       * IDs, phone numbers, durations, and code. Tabular figures matter
       * here: proportional digits make a column of numbers ragged and make a
       * live timer visibly jitter as it counts.
       */
      mono: {
        true: "font-mono tabular-nums tracking-normal",
        false: "",
      },
      /** Numeric text that must not shift width as digits change. */
      tabular: {
        true: "tabular-nums",
        false: "",
      },
      /** Uppercase eyebrow label above a section heading. */
      eyebrow: {
        true: "uppercase tracking-wider font-medium",
        false: "",
      },
      /**
       * Clamp to a single line with an ellipsis. Needs an explicit `min-w-0`
       * from the flex parent to actually take effect, which `Row` and `Stack`
       * already set.
       */
      truncate: {
        true: "truncate",
        false: "",
      },
    },
    defaultVariants: {
      weight: "regular",
      tone: "default",
      prose: false,
      mono: false,
      tabular: false,
      eyebrow: false,
      truncate: false,
    },
  },
);

export type TextSize = NonNullable<VariantProps<typeof text>["size"]>;
export type TextWeight = NonNullable<VariantProps<typeof text>["weight"]>;
export type TextTone = NonNullable<VariantProps<typeof text>["tone"]>;

/** Clamp to a fixed number of lines. Used for descriptions in list rows. */
const clampClass = {
  2: "line-clamp-2",
  3: "line-clamp-3",
} satisfies Record<2 | 3, string>;

/**
 * Attributes are typed against `HTMLElement` rather than a concrete element so
 * `as` stays sound, since handler parameters are checked contravariantly.
 */
export type TextProps = Omit<React.HTMLAttributes<HTMLElement>, "className" | "color"> &
  VariantProps<typeof text> & {
    /**
     * `span` when the text sits inline inside other content, `p` for a
     * standalone paragraph, `div` when it wraps block content. Defaults to `p`.
     */
    as?: "p" | "span" | "div" | "dd" | "dt" | "li" | "figcaption";
    /** Clamp to 2 or 3 lines. */
    clamp?: 2 | 3;
    /** Layout adjustments from the caller. Never a design value; lint enforces it. */
    className?: string;
  };

export function Text({
  as: Element = "p",
  size,
  weight,
  tone,
  prose,
  mono,
  tabular,
  eyebrow,
  truncate,
  clamp,
  className,
  children,
  lang,
  ...rest
}: TextProps) {
  const defaultSize: TextSize = lang?.startsWith("hi") ? "hindi" : mono ? "data" : "md";
  return (
    <Element
      {...rest}
      lang={lang}
      className={cn(
        text({ size: size ?? defaultSize, weight, tone, prose, mono, tabular, eyebrow, truncate }),
        clamp === undefined ? undefined : clampClass[clamp],
        className,
      )}
    >
      {children}
    </Element>
  );
}
