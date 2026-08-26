"use client";

import * as RadixTabs from "@radix-ui/react-tabs";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { font, fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";
import type { StyleProp } from "./style-props";

/**
 * Tabbed panels.
 *
 * On Radix for the keyboard contract: arrow keys move between tabs, Home and End
 * jump to the ends, and only the selected tab is in the page tab order so a
 * keyboard user tabs into the panel rather than through every tab first. That
 * behaviour is what separates real tabs from styled buttons.
 *
 * Tabs are for alternate views of one subject. If the panels are unrelated, or a
 * user needs two of them at once, the answer is navigation rather than tabs.
 */

const styles = stylex.create({
  list: {
    display: "flex",
    alignItems: "stretch",
    gap: space.xs,
    // A row of tabs must scroll rather than wrap: wrapping changes the header's
    // height and pushes the panel down as the window narrows.
    overflowX: "auto",
    overflowY: "hidden",
    scrollbarWidth: "none",
    "::-webkit-scrollbar": { display: "none" },

    borderBlockEndWidth: border.thin,
    borderBlockEndStyle: "solid",
    borderBlockEndColor: color.border,
  },

  trigger: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.sm,
    flexShrink: 0,

    minHeight: size.controlMd,
    paddingBlock: space.sm,
    paddingInline: space.md,

    fontFamily: font.sans,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.none,
    whiteSpace: "nowrap",

    backgroundColor: {
      default: "transparent",
      ":hover": color.surfaceHover,
    },
    color: {
      default: color.textMuted,
      ":hover": color.text,
    },
    borderWidth: 0,
    borderStartStartRadius: radius.sm,
    borderStartEndRadius: radius.sm,
    cursor: "pointer",

    // The selected underline, drawn as a bottom border that sits on the list's
    // own rule. Transparent when unselected so the tab never changes height.
    borderBlockEndWidth: border.marker,
    borderBlockEndStyle: "solid",
    borderBlockEndColor: "transparent",
    // Pulls the tab down so its border covers the list's rule rather than
    // stacking below it.
    marginBlockEnd: `calc(-1 * ${border.thin})`,

    transitionProperty: "color, background-color, border-color",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    outlineStyle: {
      default: "none",
      ":focus-visible": "solid",
    },
    outlineWidth: border.thick,
    outlineColor: color.focusRing,
    outlineOffset: `calc(-1 * ${border.thick})`,

    // Radix sets this on the selected tab. Weight and color change together
    // with the underline so selection survives without color vision.
    ":is([data-state='active'])": {
      color: color.accentText,
      fontWeight: fontWeight.semibold,
      borderBlockEndColor: color.accent,
    },

    ":disabled": {
      color: color.textDisabled,
      cursor: "not-allowed",
      backgroundColor: "transparent",
    },
  },

  panel: {
    paddingBlockStart: space.xl,
    outlineStyle: {
      default: "none",
      ":focus-visible": "solid",
    },
    outlineWidth: border.thick,
    outlineColor: color.focusRing,
    outlineOffset: space.xs,
  },

  count: {
    color: color.textSubtle,
    fontVariantNumeric: "tabular-nums",
  },
});

export type TabDefinition = {
  /** Stable identifier, used as the value and in the URL when tabs are routed. */
  value: string;
  label: string;
  /** A count shown after the label, for example the number of rows in a list. */
  count?: number;
  icon?: React.ReactNode;
  disabled?: boolean;
};

export type TabsProps = {
  tabs: readonly TabDefinition[];
  /** Selected tab. Controlled when provided. */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Initially selected tab when uncontrolled. Defaults to the first tab. */
  defaultValue?: string;
  /**
   * Panel content per tab value. Only the selected panel is mounted, so a heavy
   * panel costs nothing until its tab is opened.
   */
  children: React.ReactNode;
  /** Names the tab list for assistive technology, for example "Agent settings". */
  label: string;
  style?: StyleProp;
};

export function Tabs({
  tabs,
  value,
  onValueChange,
  defaultValue,
  children,
  label,
  style,
}: TabsProps) {
  const firstTab = tabs[0];
  const resolvedDefault = defaultValue ?? firstTab?.value;

  return (
    <RadixTabs.Root
      {...(value === undefined ? {} : { value })}
      {...(onValueChange === undefined ? {} : { onValueChange })}
      {...(resolvedDefault === undefined ? {} : { defaultValue: resolvedDefault })}
      {...stylex.props(style)}
    >
      <RadixTabs.List aria-label={label} {...stylex.props(styles.list)}>
        {tabs.map((tab) => (
          <RadixTabs.Trigger
            key={tab.value}
            value={tab.value}
            disabled={tab.disabled ?? false}
            {...stylex.props(styles.trigger)}
          >
            {tab.icon}
            {tab.label}
            {tab.count === undefined ? null : (
              <span {...stylex.props(styles.count)}>{tab.count}</span>
            )}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {children}
    </RadixTabs.Root>
  );
}

export type TabPanelProps = {
  value: string;
  children: React.ReactNode;
  style?: StyleProp;
};

export function TabPanel({ value, children, style }: TabPanelProps) {
  return (
    <RadixTabs.Content value={value} {...stylex.props(styles.panel, style)}>
      {children}
    </RadixTabs.Content>
  );
}
