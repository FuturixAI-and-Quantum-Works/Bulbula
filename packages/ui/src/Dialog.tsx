"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { layer, radius, shadow, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import { Heading } from "./Heading";
import { IconButton } from "./IconButton";
import { Text } from "./Text";
import type { StyleProp } from "./style-props";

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

const styles = stylex.create({
  overlay: {
    position: "fixed",
    inset: 0,
    zIndex: layer.overlay,
    backgroundColor: color.surfaceOverlay,
    // The scrim fades rather than appearing, so the page dimming reads as the
    // dialog arriving rather than as a flash.
    animationName: stylex.keyframes({
      from: { opacity: 0 },
      to: { opacity: 1 },
    }),
    animationDuration: duration.normal,
    animationTimingFunction: easing.out,
  },

  content: {
    position: "fixed",
    zIndex: layer.dialog,
    left: "50%",
    top: "50%",
    translate: "-50% -50%",

    display: "flex",
    flexDirection: "column",
    gap: space.lg,

    backgroundColor: color.surfaceRaised,
    borderRadius: radius.xl,
    boxShadow: shadow.xl,
    padding: space.xl,

    width: "100%",
    // Never wider than the viewport on a phone, never wider than a readable
    // measure on a monitor.
    maxWidth: size.measureForm,
    maxHeight: "calc(100dvh - 2rem)",
    overflowY: "auto",

    outlineStyle: "none",

    // Scales up from slightly small as it fades in. A dialog that only fades
    // reads as a flat image appearing; the scale gives it a direction.
    animationName: stylex.keyframes({
      from: { opacity: 0, scale: "0.96", translate: "-50% -48%" },
      to: { opacity: 1, scale: "1", translate: "-50% -50%" },
    }),
    animationDuration: duration.normal,
    animationTimingFunction: easing.out,

    // On a narrow screen the dialog sits at the bottom as a sheet, which is
    // where a thumb can reach it.
    [media.belowSm]: {
      top: "auto",
      bottom: 0,
      translate: "-50% 0",
      maxWidth: "100%",
      borderEndEndRadius: 0,
      borderEndStartRadius: 0,
    },
  },

  wide: {
    maxWidth: size.measurePage,
  },

  header: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.lg,
  },

  headerText: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    minWidth: 0,
  },

  footer: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space.sm,
  },
});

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
  /** A wider dialog, for content that genuinely needs the room such as a table. */
  wide?: boolean;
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
  style?: StyleProp;
};

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide = false,
  hideCloseButton = false,
  dismissible = true,
  style,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay {...stylex.props(styles.overlay)} />
        <RadixDialog.Content
          {...stylex.props(styles.content, wide && styles.wide, style)}
          {...(dismissible ? {} : blockDismissal)}
        >
          <div {...stylex.props(styles.header)}>
            <div {...stylex.props(styles.headerText)}>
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

          {footer === undefined ? null : <div {...stylex.props(styles.footer)}>{footer}</div>}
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
