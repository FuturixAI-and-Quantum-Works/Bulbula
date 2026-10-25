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
          // A segmented control, after ElevenLabs' "Workflow | Preview": the tabs sit
          // in one tinted tray and the selected one is a white tile lifted out of it.
          // It reads as a single control with a state, where an underline reads as
          // page structure.
          "flex w-fit max-w-full items-stretch gap-1 p-1",
          "rounded-md bg-neutral-subtle",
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
              "inline-flex items-center gap-2 shrink-0",
              "min-h-control-xs py-1 px-3",
              "font-sans text-sm font-medium leading-none whitespace-nowrap",
              "text-muted-foreground not-data-[state=active]:hover:text-foreground",
              "rounded-sm cursor-pointer",
              // A hairline on every tab, transparent until selected, so the selected
              // tile never changes size.
              "border border-transparent bg-transparent",
              "transition-[color,background-color,border-color] duration-instant ease-out",
              // The focus ring is inset, because an outset ring on a tab inside the
              // capsule is clipped by the scroll container.
              "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
              // Radix sets this on the selected tab: a white tile with a hairline, and
              // ink text. The fill and the border carry selection, so it survives
              // without color vision.
              "data-[state=active]:bg-surface data-[state=active]:border-border-default data-[state=active]:text-foreground",
              "disabled:text-disabled-foreground disabled:cursor-not-allowed disabled:bg-transparent",
            )}
          >
            {tab.icon}
            {tab.label}
            {tab.count === undefined ? null : (
              <span className="text-subtle-foreground tabular-nums">{tab.count}</span>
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
