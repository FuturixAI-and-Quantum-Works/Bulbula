import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { radius, shadow, space } from "@voxai/tokens/space.stylex";
import { fontSize, fontWeight, letterSpacing, lineHeight } from "@voxai/tokens/type.stylex";
import { media } from "@voxai/tokens/media.stylex";

/**
 * Placeholder home page. It exists to prove the StyleX pipeline compiles
 * tokens, themes, media queries, and pseudo-states end to end; the real
 * marketing and dashboard surfaces replace it.
 */

const styles = stylex.create({
  main: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    minHeight: "100dvh",
    gap: space.lg,
    paddingInline: space.lg,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.md,
    backgroundColor: color.surface,
    borderRadius: radius.xl,
    boxShadow: shadow.md,
    padding: { default: space.xl, [media.md]: space.xxl },
    maxWidth: "36rem",
  },
  title: {
    margin: 0,
    fontSize: { default: fontSize.xxl, [media.md]: fontSize.xxxl },
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.tight,
    lineHeight: lineHeight.tight,
  },
  body: {
    margin: 0,
    color: color.textMuted,
    lineHeight: lineHeight.relaxed,
  },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: color.accentSubtle,
    color: color.accentText,
    borderRadius: radius.full,
    paddingBlock: space.xs,
    paddingInline: space.md,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    letterSpacing: letterSpacing.wider,
    textTransform: "uppercase",
  },
});

export default function HomePage() {
  return (
    <main {...stylex.props(styles.main)}>
      <div {...stylex.props(styles.card)}>
        <span {...stylex.props(styles.badge)}>Setting up</span>
        <h1 {...stylex.props(styles.title)}>VoxAI</h1>
        <p {...stylex.props(styles.body)}>
          Voice agents that answer and place real phone calls. The design system is wired and the
          dashboard is being built on top of it.
        </p>
      </div>
    </main>
  );
}
