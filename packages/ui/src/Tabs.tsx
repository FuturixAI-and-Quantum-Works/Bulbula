"use client";

import * as RadixTabs from "@radix-ui/react-tabs";
import { cn } from "./cn";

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
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Tabs({
  tabs,
  value,
  onValueChange,
  defaultValue,
  children,
  label,
  className,
}: TabsProps) {
  const firstTab = tabs[0];
  const resolvedDefault = defaultValue ?? firstTab?.value;

  return (
    <RadixTabs.Root
      {...(value === undefined ? {} : { value })}
      {...(onValueChange === undefined ? {} : { onValueChange })}
      {...(resolvedDefault === undefined ? {} : { defaultValue: resolvedDefault })}
      {...(className === undefined ? {} : { className })}
    >
      <RadixTabs.List
        aria-label={label}
        className={cn(
          // A hairline under the row with a 2px underline on the selected tab, which
          // reads as page structure: these are sections of one page, where a
          // `SegmentedControl` is a filter.
          "flex w-full max-w-full items-stretch gap-6",
          "border-b border-border-default",
          // A row of tabs must scroll rather than wrap: wrapping changes the
          // header's height and pushes the panel down as the window narrows.
          "overflow-x-auto overflow-y-hidden",
          "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        )}
      >
        {tabs.map((tab) => (
          <RadixTabs.Trigger
            key={tab.value}
            value={tab.value}
            disabled={tab.disabled ?? false}
            className={cn(
              "relative inline-flex items-center gap-2 shrink-0",
              "h-control-lg p-0 bg-transparent border-0",
              "font-sans text-button whitespace-nowrap",
              "text-muted-foreground not-data-[state=active]:hover:text-foreground",
              "rounded-xs cursor-pointer",
              "transition-[color] duration-instant ease-out",
              // The focus ring is inset, because an outset ring on a tab is clipped by
              // the scroll container.
              "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              // Radix sets this on the selected tab. The underline sits on the bottom
              // edge rather than over the hairline, since the list scrolls and so
              // clips anything drawn outside its own box. The underline and the ink
              // carry selection together, so it survives without color vision.
              "data-[state=active]:text-foreground",
              "after:content-[''] after:absolute after:inset-x-0 after:bottom-0",
              "after:h-0.5 after:rounded-pill after:bg-accent",
              "after:opacity-0 data-[state=active]:after:opacity-100",
              "after:transition-[opacity] after:duration-fast after:ease-out",
              "disabled:text-disabled-foreground disabled:cursor-not-allowed",
            )}
          >
            {tab.icon}
            {tab.label}
            {tab.count === undefined ? null : (
              <span className="text-caption text-subtle-foreground tabular-nums">{tab.count}</span>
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
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function TabPanel({ value, children, className }: TabPanelProps) {
  return (
    <RadixTabs.Content
      value={value}
      className={cn(
        "pt-6",
        "outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
        className,
      )}
    >
      {children}
    </RadixTabs.Content>
  );
}
