"use client";

import * as RadixMenu from "@radix-ui/react-dropdown-menu";
import { cn } from "./cn";

/**
 * A dropdown menu of actions, opened by a control.
 *
 * On Radix for the same reason as `Dialog`: the correct behaviour here is
 * entirely in the parts that are invisible when they work. Focus moves into the
 * menu on open and back to the trigger on close, arrow keys move between items
 * while Escape and an outside click dismiss, typing jumps to a matching item, and
 * the trigger carries `aria-expanded` and `aria-haspopup` without the caller
 * thinking about it. A menu hand-rolled from a button and an absolutely
 * positioned list has none of that and looks identical in a screenshot.
 *
 * For actions and navigation. A menu is not a form control: if the user is
 * choosing a value to submit, that is a `Select`, which is a native element with
 * mobile affordances this cannot match.
 */

export type MenuProps = {
  /**
   * The control that opens the menu. Rendered through Radix's `asChild`, so pass
   * a single `Button` or `IconButton` and it receives the trigger's props rather
   * than being wrapped in an extra element.
   */
  trigger: React.ReactNode;
  /** `MenuItem`, `MenuLabel`, and `MenuSeparator`. */
  children: React.ReactNode;
  /**
   * Names the menu for assistive technology, for example "Workspace" or
   * "Account". Required: a menu announced as an unnamed list of options gives no
   * clue what the options are for.
   */
  label: string;
  /** Preferred side. Flips automatically when there is no room. */
  side?: "top" | "right" | "bottom" | "left";
  /**
   * Edge alignment against the trigger. Defaults to `start`, which is right for a
   * menu hanging off a wide control such as a workspace switcher; `end` suits a
   * menu opened from an icon button at the trailing edge of a header.
   */
  align?: "start" | "center" | "end";
  /**
   * Matches the menu's width to the trigger's. For a switcher, where a menu
   * narrower or wider than the control it replaces reads as a different control.
   */
  matchTriggerWidth?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Menu({
  trigger,
  children,
  label,
  side = "bottom",
  align = "start",
  matchTriggerWidth = false,
  className,
}: MenuProps) {
  return (
    <RadixMenu.Root>
      <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          side={side}
          align={align}
          sideOffset={6}
          // Keeps the menu inside the viewport instead of letting it run off the
          // bottom of a short window, which is how a menu opened from a header on
          // a laptop loses its last item.
          collisionPadding={8}
          aria-label={label}
          className={cn(
            // Above `Dialog`'s content (z-500), because the workspace switcher
            // lives inside the mobile nav drawer and a menu rendering *behind*
            // the sheet that opened it is unusable.
            "z-600",
            "flex flex-col gap-1 min-w-0",
            "bg-surface-raised rounded-md border border-border-default shadow-lg p-1",
            "font-sans",
            // A long workspace list has to scroll rather than grow past the
            // window. The Radix variable is the space actually available after
            // collision handling, so this adapts to where the menu opened.
            "max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto",
            "min-w-(--radix-dropdown-menu-trigger-width)",
            "outline-none",
            matchTriggerWidth && "w-(--radix-dropdown-menu-trigger-width)",
            // Grows from the edge nearest the trigger, so the motion points back
            // at the control that opened it.
            "origin-(--radix-dropdown-menu-content-transform-origin)",
            // Radix keeps the element mounted while closing, which is the only
            // hook for timing the exit. The exit only fades: scaling back down
            // draws the eye to something the user has finished with.
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:duration-fast",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-fast",
            className,
          )}
        >
          {children}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}

/**
 * The shared appearance of a menu row.
 *
 * `MenuItem` renders two different elements depending on whether it navigates or
 * acts, and both must look identical, so the classes live here rather than being
 * duplicated across the two branches.
 */
const menuItemClass = [
  "flex items-center gap-2 w-full",
  // 32px for a pointer. Fingers get the 44px floor every other control has, since a
  // menu row is a tap target.
  "min-h-control-sm pointer-coarse:min-h-touch py-1 px-2 rounded-sm",
  "text-start text-base font-normal leading-5 no-underline",
  "text-foreground",
  "cursor-pointer select-none",
  "transition-[background-color,color] duration-instant ease-out",
  // Radix moves a `data-highlighted` attribute with the keyboard *and* the
  // pointer, which is why hover is not styled separately: doing both would let a
  // stray pointer highlight one row while the keyboard highlights another.
  "data-highlighted:bg-surface-hover data-highlighted:text-foreground",
  // The chosen row of a radio group: a stronger tint and a heavier weight, so the
  // choice does not rest on the tint alone.
  "data-[state=checked]:bg-surface-selected data-[state=checked]:font-medium",
  // Radix manages focus itself and moves it item to item, so the ring is
  // suppressed in favour of the highlight. This is the rare case where that is
  // correct: the highlight is always visible and always on the focused item.
  "outline-none",
  "data-disabled:text-disabled-foreground data-disabled:cursor-not-allowed",
].join(" ");

export type MenuItemProps = {
  children: React.ReactNode;
  /**
   * The action. Omit it and pass `as`/`href` instead for a row that navigates:
   * a menu row that goes somewhere should be a real link so it can be
   * middle-clicked and copied.
   */
  onSelect?: () => void;
  /**
   * The element to render, for a router's link component. Same trade as
   * `NavItem`: the design system will not import `next/link`, so the app passes
   * `as={Link}` and types the `href` at its own call site.
   */
  as?: React.ElementType;
  href?: string;
  /** A leading glyph. Decorative; the label carries the meaning. */
  icon?: React.ReactNode;
  /** Trailing content, such as a check mark on the selected row. */
  trailing?: React.ReactNode;
  /** A destructive action: sign out, delete, revoke. */
  danger?: boolean;
  disabled?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function MenuItem({
  children,
  onSelect,
  as: Element,
  href,
  icon,
  trailing,
  danger = false,
  disabled = false,
  className,
}: MenuItemProps) {
  const classes = cn(
    menuItemClass,
    danger && "text-danger-foreground data-highlighted:bg-danger-subtle",
    className,
  );

  const content = (
    <>
      {icon === undefined ? null : (
        <span
          className="flex items-center justify-center shrink-0 size-5 text-current"
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 grow overflow-hidden text-ellipsis">{children}</span>
      {trailing === undefined ? null : (
        <span className="flex items-center shrink-0 ms-auto">{trailing}</span>
      )}
    </>
  );

  // A navigating row renders the caller's link element through `asChild`, so
  // Radix's keyboard handling applies to a real anchor rather than to a div with
  // a click handler.
  if (Element !== undefined && href !== undefined) {
    return (
      <RadixMenu.Item asChild disabled={disabled}>
        <Element href={href} className={classes}>
          {content}
        </Element>
      </RadixMenu.Item>
    );
  }

  return (
    <RadixMenu.Item
      disabled={disabled}
      // Radix passes an event so a handler can keep the menu open. Nothing here
      // needs that, and swallowing the argument keeps `onSelect` a plain
      // zero-argument callback at every call site.
      onSelect={() => onSelect?.()}
      className={classes}
    >
      {content}
    </RadixMenu.Item>
  );
}

export type MenuRadioGroupProps<Value extends string> = {
  value: Value;
  onValueChange: (value: Value) => void;
  /** `MenuRadioItem`s. */
  children: React.ReactNode;
  /** Names the group for assistive technology, for example "Theme". */
  label: string;
};

/**
 * A group of rows of which exactly one is chosen, such as a theme or a sort
 * order. Announced as a radio group with the chosen row checked, which a row of
 * ordinary `MenuItem`s with a tick drawn on one of them is not.
 *
 * Generic over the value so `onValueChange` receives the caller's own union
 * rather than a bare string it would have to narrow again.
 */
export function MenuRadioGroup<Value extends string>({
  value,
  onValueChange,
  children,
  label,
}: MenuRadioGroupProps<Value>) {
  return (
    <RadixMenu.RadioGroup
      value={value}
      aria-label={label}
      // SAFETY: Radix types the callback as `(value: string) => void`. The only values
      // it can emit are the `value` props of the `MenuRadioItem`s the caller rendered,
      // which the caller declares as `Value`, so narrowing here is sound.
      onValueChange={(next) => onValueChange(next as Value)}
    >
      {children}
    </RadixMenu.RadioGroup>
  );
}

export type MenuRadioItemProps<Value extends string> = {
  value: Value;
  children: React.ReactNode;
  /** A leading glyph. Decorative; the label carries the meaning. */
  icon?: React.ReactNode;
  className?: string;
};

/** A row in a `MenuRadioGroup`. A dot on the trailing edge marks the chosen one. */
export function MenuRadioItem<Value extends string>({
  value,
  children,
  icon,
  className,
}: MenuRadioItemProps<Value>) {
  return (
    <RadixMenu.RadioItem value={value} className={cn(menuItemClass, className)}>
      {icon === undefined ? null : (
        <span
          className="flex items-center justify-center shrink-0 size-5 text-current"
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 grow overflow-hidden text-ellipsis">{children}</span>
      <span className="flex items-center justify-center shrink-0 ms-auto size-5" aria-hidden="true">
        <RadixMenu.ItemIndicator className="size-2 rounded-full bg-foreground" />
      </span>
    </RadixMenu.RadioItem>
  );
}

export type MenuLabelProps = {
  children: React.ReactNode;
  className?: string;
};

/**
 * A heading over a group of rows. Announced as a label rather than as an item, so
 * a keyboard user skips it instead of landing on something they cannot activate.
 */
export function MenuLabel({ children, className }: MenuLabelProps) {
  return (
    <RadixMenu.Label
      className={cn(
        "px-2 pt-2 pb-1",
        "text-xs font-medium uppercase tracking-wider text-subtle-foreground",
        className,
      )}
    >
      {children}
    </RadixMenu.Label>
  );
}

/**
 * A rule between groups of rows. Marked as a separator for assistive technology,
 * which is what distinguishes a group boundary from a decorative line.
 */
export function MenuSeparator({ className }: { className?: string }) {
  return <RadixMenu.Separator className={cn("h-px my-1 bg-border-subtle", className)} />;
}
