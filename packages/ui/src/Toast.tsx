"use client";

import { Toaster as SonnerToaster, toast as sonnerToast } from "sonner";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, shadow, space } from "@voxai/tokens/space.stylex";
import { font, fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";

/**
 * Transient confirmations and failures.
 *
 * A toast is the wrong place for anything a user must act on or read carefully:
 * it disappears on a timer, it can be missed entirely, and stacking several
 * makes all of them unreadable. Use it to confirm something worked, or to report
 * a failure the user can retry from where they already are. A blocking decision
 * belongs in a dialog, and a field-level problem belongs next to the field.
 *
 * Sonner handles the parts that are tedious to get right: a live region so a
 * screen reader announces new toasts, pausing the dismiss timer on hover and on
 * window blur so a toast is not lost while the user is elsewhere, and stacking
 * with a cap.
 */

const styles = stylex.create({
  toast: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.md,
    width: "100%",

    backgroundColor: color.surfaceRaised,
    color: color.text,
    borderRadius: radius.lg,
    borderWidth: border.thin,
    borderStyle: "solid",
    borderColor: color.border,
    boxShadow: shadow.lg,
    padding: space.lg,

    fontFamily: font.sans,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },

  title: {
    fontWeight: fontWeight.medium,
  },

  description: {
    color: color.textMuted,
    fontSize: fontSize.xs,
  },

  // Tone comes from a left border rather than a tinted background, so the text
  // keeps the same contrast in every tone and only the marker changes.
  success: { borderInlineStartWidth: border.marker, borderInlineStartColor: color.success },
  error: { borderInlineStartWidth: border.marker, borderInlineStartColor: color.danger },
  warning: { borderInlineStartWidth: border.marker, borderInlineStartColor: color.warning },
  info: { borderInlineStartWidth: border.marker, borderInlineStartColor: color.info },
});

/**
 * Mount once near the root of the app.
 *
 * Sonner styles its own container, so the class names below are how our tokens
 * reach it. This is the one place in the codebase that passes StyleX output to a
 * third-party component's className API, because Sonner offers no other way to
 * restyle the toast it renders internally.
 */
export function Toaster() {
  const toastClass = stylex.props(styles.toast).className ?? "";
  const titleClass = stylex.props(styles.title).className ?? "";
  const descriptionClass = stylex.props(styles.description).className ?? "";

  return (
    <SonnerToaster
      position="bottom-right"
      // Long enough to read a sentence, short enough not to linger over the work.
      duration={5000}
      // Beyond three, the stack covers content and none of them get read.
      visibleToasts={3}
      gap={12}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: toastClass,
          title: titleClass,
          description: descriptionClass,
          success: stylex.props(styles.toast, styles.success).className ?? "",
          error: stylex.props(styles.toast, styles.error).className ?? "",
          warning: stylex.props(styles.toast, styles.warning).className ?? "",
          info: stylex.props(styles.toast, styles.info).className ?? "",
        },
      }}
    />
  );
}

export type ToastOptions = {
  /** Secondary line under the message. */
  description?: string;
  /** A single follow-up action, for example "Undo" or "Retry". */
  action?: { label: string; onClick: () => void };
};

/**
 * Shows a toast.
 *
 * Wrapped rather than re-exported so the app has one import for notifications
 * and Sonner stays swappable, and so the tone vocabulary matches the rest of the
 * design system instead of the library's.
 */
export const toast = {
  success: (message: string, options?: ToastOptions) => sonnerToast.success(message, options),
  error: (message: string, options?: ToastOptions) => sonnerToast.error(message, options),
  warning: (message: string, options?: ToastOptions) => sonnerToast.warning(message, options),
  info: (message: string, options?: ToastOptions) => sonnerToast.info(message, options),
  /**
   * Ties a toast to a promise: pending while it runs, then success or error.
   * Use it for an action whose result the user is waiting on but should not be
   * blocked by, such as saving an agent.
   *
   * Declared with our own signature rather than re-exporting Sonner's, whose
   * return type references an internal type that cannot be named across a
   * module boundary. Returning void is also the honest contract: nothing in the
   * app needs the toast handle back.
   */
  promise: <T,>(
    promise: Promise<T>,
    messages: { loading: string; success: string; error: string },
  ): void => {
    void sonnerToast.promise(promise, messages);
  },
  dismiss: (id?: string | number): void => {
    sonnerToast.dismiss(id);
  },
};
