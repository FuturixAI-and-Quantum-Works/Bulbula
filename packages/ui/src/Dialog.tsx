"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { cn } from "./cn";
import { Heading } from "./Heading";
import { IconButton } from "./IconButton";
import { Text } from "./Text";

/**
 * A modal dialog.
 *
 * Built on Radix rather than hand-rolled, because the parts that make a modal
 * correct are the parts that are easy to get wrong and invisible when they are:
 * trapping focus inside while open, restoring it to the trigger on close,
 * marking the rest of the page inert for a screen reader, closing on Escape,
 * and preventing the background from scrolling. Reimplementing that is weeks of
 * bug reports, so we style Radix's behaviour instead.
 *
 * Requires a `title`. A dialog with no accessible name announces as an unlabelled
 * group, leaving a screen reader user inside a focus trap with no idea what for.
 */

/** Close glyph. Inline so the package has no icon-set dependency. */
function CloseIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 4 4 12M4 4l8 8" />
    </svg>
  );
}

/**
 * Cancels every gesture that would dismiss the dialog, for the non-dismissible
 * case. Spread conditionally rather than passed as `undefined`, because under
 * `exactOptionalPropertyTypes` an explicit `undefined` is not the same as an
 * absent prop and Radix's types reject it.
 */
const blockDismissal = {
  onEscapeKeyDown: (event: KeyboardEvent) => event.preventDefault(),
  onPointerDownOutside: (event: { preventDefault: () => void }) => event.preventDefault(),
  onInteractOutside: (event: { preventDefault: () => void }) => event.preventDefault(),
};

export type DialogProps = {
  /** Whether the dialog is showing. Controlled; there is no uncontrolled mode. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The dialog's accessible name and visible heading. Required. */
  title: string;
  /** One line explaining what the dialog is for, below the title. */
  description?: string;
  /** The dialog body. */
  children: React.ReactNode;
  /** Actions, right-aligned at the bottom. */
  footer?: React.ReactNode;
  /**
   * Hides the close button. Only for a dialog the user must resolve by choosing
   * one of its actions, and even then Escape still closes it unless
   * `dismissible` is false.
   */
  hideCloseButton?: boolean;
  /**
   * Allows Escape and an outside click to close. Defaults to true. Set false for
   * a destructive confirmation where an accidental click should not dismiss.
   */
  dismissible?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  hideCloseButton = false,
  dismissible = true,
  className,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          className={cn(
            "fixed inset-0 z-400 bg-overlay",
            // The scrim fades rather than appearing, so the page dimming reads
            // as the dialog arriving rather than as a flash.
            //
            // Radix keeps the element mounted while `data-state` is "closed",
            // which is the only hook for animating the exit. Without it the
            // dialog vanishes instantly while the page behind it is still
            // dimmed, and the dismissal reads as a glitch rather than a close.
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-normal",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-exit-slow",
          )}
        />
        <RadixDialog.Content
          className={cn(
            "fixed z-500 left-1/2 -translate-x-1/2",
            "flex flex-col gap-4",
            "bg-surface-raised shadow-xl p-6",
            "max-h-[calc(100dvh---spacing(8))] overflow-y-auto",
            "outline-none",
            // Sizes to its content. A confirmation is form-width, and a dialog
            // holding a wide table grows to fit it, up to the page column. No
            // `wide` flag: callers used to guess, and a one-callout dialog came out
            // 1280px wide. The floor is the form measure and the ceiling is the page
            // column or the viewport less a margin, whichever is smaller.
            "w-fit min-w-(--container-form) max-w-(--container-dialog)",
            "top-1/2 -translate-y-1/2 rounded-xl",
            // Below `sm` it docks to the bottom as a sheet, where a thumb can
            // reach it, and squares off its bottom corners against the viewport
            // edge.
            "max-sm:top-auto max-sm:bottom-0 max-sm:translate-y-0 max-sm:w-full max-sm:min-w-0 max-sm:max-w-full max-sm:rounded-b-none",
            // Scales up from slightly small as it fades in. A dialog that only
            // fades reads as a flat image appearing; the scale gives it a
            // direction. The exit settles to 0.98 rather than reversing to 0.96,
            // because retreating the way it came draws attention back to
            // something the user has just finished with.
            "ease-out fill-mode-forwards",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:duration-normal",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-98 data-[state=closed]:duration-exit-slow",
            className,
          )}
          {...(dismissible ? {} : blockDismissal)}
        >
          <div className="flex items-start justify-between gap-4">
            {/* Capped at the reading measure so a sentence does not stretch the dialog. */}
            <div className="flex flex-col gap-1 min-w-0 max-w-(--container-prose)">
              <RadixDialog.Title asChild>
                <Heading level={2} size="md">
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
            {hideCloseButton ? null : (
              <RadixDialog.Close asChild>
                <IconButton label="Close" icon={<CloseIcon />} size="sm" variant="ghost" />
              </RadixDialog.Close>
            )}
          </div>

          {children}

          {footer === undefined ? null : (
            <div className="flex flex-wrap justify-end gap-2">{footer}</div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * Opens a dialog from a control, wiring the trigger so focus returns to it on
 * close. Use this instead of managing `open` by hand when the dialog is opened
 * by a button that is always on screen.
 */
export const DialogTrigger = RadixDialog.Trigger;

/**
 * Closes the dialog from inside it. Wrap a `Button` with `asChild` so a Cancel
 * action does not need a callback threaded down to it.
 */
export const DialogClose = RadixDialog.Close;
