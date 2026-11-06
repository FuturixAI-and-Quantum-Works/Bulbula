"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import * as RadixDialog from "@radix-ui/react-dialog";
import { cn } from "./cn";
import { Heading } from "./Heading";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { Text } from "./Text";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A panel that slides in from an edge of the viewport.
 *
 * On Radix's dialog, exactly like `Dialog`, and for the same reasons: focus moves
 * into the panel on open and returns to the trigger on close, Escape dismisses,
 * the rest of the page goes inert for a screen reader, and the background stops
 * scrolling. A nav drawer that misses any one of those traps a keyboard user
 * behind an invisible panel, and all four are invisible in a screenshot.
 *
 * A separate primitive from `Dialog` rather than a variant of it. A dialog is
 * centered, sized to its content, and dismissed by resolving it; a drawer is
 * pinned to an edge, full-height, and dismissed by leaving. Reaching that layout
 * by passing a `className` into `Dialog` would mean a caller overriding its
 * centering, its measure, and its radius, which is restyling a primitive rather
 * than positioning it.
 *
 * Requires a `title`. Without an accessible name the panel announces as an
 * unlabelled group, which leaves a screen reader user inside a focus trap with no
 * idea what for. Pass `hideTitle` when the panel's purpose is already obvious to a
 * sighted user and a visible heading would only take space.
 */

/**
 * Position, entry direction, and which edge is squared off, per side.
 *
 * Written out in full per side rather than composed from a variable, because
 * Tailwind's scanner reads raw source text: a class built up by interpolation
 * never appears literally in the file, so no CSS is emitted for it and the drawer
 * would simply not move. See AGENTS.md §3.
 *
 * The animation slides *toward* its own edge on exit, which never extends the
 * document's scrollable area in either direction. A transform counts toward
 * scroll overflow even though it does not affect layout, and a panel animating
 * away from its edge would put a horizontal scrollbar on the whole page for the
 * length of the exit. AGENTS.md §3a.
 */
const sideClass = {
  start: [
    "inset-y-0 start-0 h-dvh",
    "rounded-e-2xl",
    "data-[state=open]:slide-in-from-start data-[state=closed]:slide-out-to-start",
  ].join(" "),
  end: [
    "inset-y-0 end-0 h-dvh",
    "rounded-s-2xl",
    "data-[state=open]:slide-in-from-end data-[state=closed]:slide-out-to-end",
  ].join(" "),
  bottom: [
    "inset-x-0 bottom-0 max-h-[90%]",
    "rounded-t-2xl",
    "data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom",
  ].join(" "),
} satisfies Record<"start" | "end" | "bottom", string>;

/** Which axis the panel is sized on. A side drawer takes a width, a sheet a height. */
const sideSize = {
  start: "w-(--spacing-sidebar) max-w-[85%]",
  end: "w-(--spacing-sidebar) max-w-[85%]",
  bottom: "w-full",
} satisfies Record<"start" | "end" | "bottom", string>;

/**
 * A panel for a form rather than a list of links: wide enough for a slider and its number
 * box on one row, and the whole viewport where that is narrower, since a phone has no
 * page behind a panel worth leaving visible.
 */
const wideSize = "w-(--container-aside) max-w-full";

export type DrawerProps = {
  /** Whether the drawer is showing. Controlled; there is no uncontrolled mode. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The panel's accessible name, and its visible heading unless `hideTitle`. */
  title: string;
  /**
   * Keeps `title` as the accessible name but does not paint it. For a nav drawer,
   * where the content says what the panel is and a heading is redundant.
   */
  hideTitle?: boolean;
  /**
   * One line under the title saying what the panel is for, which also describes the panel
   * to assistive technology. Painted with the title, and kept for a screen reader alone
   * with `hideTitle`.
   */
  description?: string;
  /**
   * What stays pinned under the title while the content scrolls, such as a search field.
   * Shown only with a painted title.
   */
  header?: React.ReactNode;
  children: React.ReactNode;
  /**
   * Which edge it comes from. `start` and `end` are writing-direction relative,
   * so a right-to-left locale gets the correct side without a second layout.
   * Defaults to `start`, which is where a nav drawer belongs.
   */
  side?: "start" | "end" | "bottom";
  /**
   * `narrow` is the nav panel's width and the default. `wide` is for a panel that holds a
   * form. Has no effect on a `bottom` sheet, which is always full width.
   */
  width?: "narrow" | "wide";
  /**
   * The control that opened the drawer, to return focus to on close.
   *
   * Radix restores focus by itself only when the opening control is its own
   * `Dialog.Trigger`, which requires the trigger to be inside this component's
   * subtree. A nav drawer's trigger is in the header instead, a different part of
   * the layout entirely, so in that arrangement Radix has nothing to restore to
   * and focus falls to `<body>`. Measured: after Escape, `document.activeElement`
   * was `BODY`, which drops a keyboard user back to the top of the page and makes
   * the next Tab start over from the skip link.
   *
   * Pass the trigger's ref and focus goes back where it came from. Optional
   * because a drawer whose trigger *is* inside it does not need it.
   */
  restoreFocusTo?: React.RefObject<HTMLElement | null>;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Drawer({
  open,
  onOpenChange,
  title,
  hideTitle = false,
  description,
  header,
  children,
  side = "start",
  width = "narrow",
  restoreFocusTo,
  className,
}: DrawerProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          className={cn(
            "fixed inset-0 z-400 bg-overlay",
            // Radix keeps the overlay mounted while `data-state` is "closed",
            // which is the only hook for animating the exit. Without it the panel
            // animates out while the page behind it is still dimmed, and the
            // dismissal reads as a glitch.
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-normal",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-slow",
          )}
        />
        <RadixDialog.Content
          className={cn(
            "fixed z-500 flex flex-col",
            "bg-surface-raised shadow-xl",
            // The panel scrolls internally. A nav list longer than a short
            // viewport would otherwise be cut off with no way to reach the rest.
            "overflow-y-auto overscroll-contain",
            "outline-none",
            sideClass[side],
            side !== "bottom" && width === "wide" ? wideSize : sideSize[side],
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:duration-slow",
            "data-[state=closed]:animate-out data-[state=closed]:duration-exit-slow",
            className,
          )}
          /*
            Return focus to the control that opened the drawer.

            Radix fires this as the panel closes and would otherwise leave focus on
            `<body>` whenever the trigger is not its own `Dialog.Trigger`, which is the
            case for a nav drawer opened from the header. `preventDefault` first,
            because Radix's own default is what puts focus back on the trigger *inside*
            its subtree, so letting it run and then moving focus fights it.

            Guarded on the element still existing: a trigger that unmounted while the
            drawer was open has nothing to receive focus, and calling `focus()` on null
            would throw during a close.
          */
          onCloseAutoFocus={(event) => {
            const trigger = restoreFocusTo?.current;
            if (trigger === undefined || trigger === null) {
              return;
            }
            event.preventDefault();
            trigger.focus();
          }}
        >
          {/*
            The title is always in the accessibility tree, painted or not: it is
            what Radix uses as the panel's accessible name, and omitting it leaves
            the focus trap unlabelled.
          */}
          {hideTitle ? (
            <>
              <RadixDialog.Title asChild>
                <VisuallyHidden as="span">{title}</VisuallyHidden>
              </RadixDialog.Title>
              {description === undefined ? null : (
                <RadixDialog.Description asChild>
                  <VisuallyHidden as="span">{description}</VisuallyHidden>
                </RadixDialog.Description>
              )}
            </>
          ) : (
            // Pinned, so a long form scrolls under its title and the close button stays
            // in reach. The rule below it is what separates the two once content slides
            // underneath.
            <div className="sticky top-0 z-10 flex flex-col gap-4 border-b border-border-default bg-surface-raised p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <RadixDialog.Title asChild>
                    <Heading level={2} size="lg">
                      {title}
                    </Heading>
                  </RadixDialog.Title>
                  {description === undefined ? null : (
                    <RadixDialog.Description asChild>
                      <Text size="sm" tone="muted">
                        {description}
                      </Text>
                    </RadixDialog.Description>
                  )}
                </div>
                <RadixDialog.Close asChild>
                  <IconButton
                    label="Close"
                    icon={<Icon icon={Cancel01Icon} size="sm" />}
                    size="sm"
                    variant="ghost"
                  />
                </RadixDialog.Close>
              </div>
              {header}
            </div>
          )}

          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * Closes the drawer from inside it, so a nav item does not need a callback
 * threaded down to it. Wrap a control with `asChild`.
 */
export const DrawerClose = RadixDialog.Close;
