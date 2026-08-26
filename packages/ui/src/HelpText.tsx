import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { fontSize, lineHeight } from "@voxai/tokens/type.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * Secondary text under a control: a hint about what to enter, or the reason a
 * value was rejected.
 *
 * `HelpText` never wires itself to a control. Association is `Field`'s job,
 * which owns the generated ids and passes `aria-describedby` to the input, so a
 * hint rendered on its own cannot silently become unannounced text.
 */

const styles = stylex.create({
  root: {
    // Smaller than body text so it reads as subordinate to the control's label
    // without needing a second color to say so.
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
    // Help text often wraps to two lines under a narrow field, so it gets a
    // reading line height rather than the tight one controls use.
    margin: 0,
  },
  muted: {
    color: color.textMuted,
  },
  error: {
    // Paired with the icon and the thicker border on the control itself, so the
    // error is never carried by this color alone.
    color: color.dangerText,
  },
});

export type HelpTextTone = "muted" | "error";

const toneStyles = {
  muted: styles.muted,
  error: styles.error,
} satisfies Record<HelpTextTone, stylex.StyleXStyles>;

export type HelpTextProps = PolymorphicProps<"p"> & {
  /**
   * `muted` for guidance, `error` for a validation failure. Defaults to
   * `muted`.
   */
  tone?: HelpTextTone;
};

export function HelpText({ tone = "muted", style, children, ...rest }: HelpTextProps) {
  return (
    <p {...rest} {...stylex.props(styles.root, toneStyles[tone], style)}>
      {children}
    </p>
  );
}
