import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { font, fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * One entry in a navigation list.
 *
 * Renders an anchor, so it behaves like a link: middle-click opens a new tab,
 * copy-link works, and the browser shows the destination on hover. A nav item
 * built from a button with an onClick handler loses all of that.
 *
 * The active state uses a fill, a weight change, and a leading marker rather
 * than color alone, because in a sidebar of a dozen items the current location
 * has to survive a glance, a colorblind user, and a dim display.
 */

const styles = stylex.create({
  root: {
    display: "flex",
    alignItems: "center",
    gap: space.md,

    minHeight: size.touchTarget,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderRadius: radius.md,

    fontFamily: font.sans,
    fontSize: fontSize.md,
    fontWeight: fontWeight.regular,
    lineHeight: lineHeight.none,
    // A sidebar has a fixed width, so a long label truncates rather than
    // wrapping to a second line and breaking the vertical rhythm.
    whiteSpace: "nowrap",
    textDecoration: "none",

    color: {
      default: color.textMuted,
      ":hover": color.text,
    },
    backgroundColor: {
      default: "transparent",
      ":hover": color.surfaceHover,
    },

    // The marker rail. Always present as a transparent border so the label
    // never shifts sideways when an item becomes active.
    borderInlineStartWidth: border.marker,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: "transparent",

    transitionProperty: "background-color, color, border-color",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    outlineStyle: {
      default: "none",
      ":focus-visible": "solid",
    },
    outlineWidth: border.thick,
    outlineColor: color.focusRing,
    outlineOffset: border.thin,
  },

  active: {
    color: color.accentText,
    backgroundColor: color.accentSubtle,
    borderInlineStartColor: color.accent,
    fontWeight: fontWeight.medium,
  },

  disabled: {
    color: color.textDisabled,
    pointerEvents: "none",
  },

  icon: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: size.iconMd,
    height: size.iconMd,
    // Inherits the item's color so the icon and label always agree, including
    // in the active and hover states.
    color: "currentColor",
  },

  label: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    minWidth: 0,
    flexGrow: 1,
  },

  /** A count or status pushed to the trailing edge. */
  trailing: {
    display: "flex",
    alignItems: "center",
    flexShrink: 0,
    marginInlineStart: "auto",
  },

  /** Collapsed rail: icon only, centered, label hidden. */
  collapsed: {
    justifyContent: "center",
    paddingInline: space.sm,
  },
});

export type NavItemProps = Omit<PolymorphicProps<"a">, "children"> & {
  href: string;
  /** The visible label. Also the accessible name when collapsed. */
  label: string;
  /** A leading glyph. Decorative, since the label carries the meaning. */
  icon?: React.ReactNode;
  /** A count, badge, or status at the trailing edge. */
  trailing?: React.ReactNode;
  /** The current location. Sets `aria-current`, not just a visual state. */
  active?: boolean;
  disabled?: boolean;
  /** Icon-only rail. The label becomes the accessible name. */
  collapsed?: boolean;
};

export function NavItem({
  href,
  label,
  icon,
  trailing,
  active = false,
  disabled = false,
  collapsed = false,
  style,
  ...rest
}: NavItemProps) {
  return (
    <a
      {...rest}
      href={href}
      // The real signal for assistive technology. The fill and marker are the
      // visual half of the same statement.
      aria-current={active ? "page" : undefined}
      aria-disabled={disabled || undefined}
      // Collapsed, the visible text is gone, so the label has to come from
      // somewhere the accessibility tree can still reach.
      aria-label={collapsed ? label : undefined}
      {...stylex.props(
        styles.root,
        active && styles.active,
        disabled && styles.disabled,
        collapsed && styles.collapsed,
        style,
      )}
    >
      {icon === undefined ? null : (
        <span {...stylex.props(styles.icon)} aria-hidden="true">
          {icon}
        </span>
      )}
      {collapsed ? null : <span {...stylex.props(styles.label)}>{label}</span>}
      {collapsed || trailing === undefined ? null : (
        <span {...stylex.props(styles.trailing)}>{trailing}</span>
      )}
    </a>
  );
}
