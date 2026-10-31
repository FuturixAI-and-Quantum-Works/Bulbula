"use client";

import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { Toaster as SonnerToaster, toast as sonnerToast } from "sonner";
import { Icon } from "./Icon";
import { Spinner } from "./Spinner";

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

/**
 * The inverse plane: charcoal with paper text in light, paper with charcoal text in
 * dark. A toast is the one small thing that has to read as a different layer from the
 * page it floats over, and flipping the polarity does that without a status color.
 */
const toastClass = [
  "flex items-center gap-3 w-full max-w-sm",
  "bg-surface-inverse text-foreground-inverse",
  "rounded-lg shadow-md px-4 py-3",
  "font-sans text-base",
].join(" ");

/**
 * The one action, set as an underlined text button. Its ring takes the inverse text
 * color, since the page's indigo ring would not show against the plane.
 */
const actionClass = [
  "ms-auto shrink-0 px-2 rounded-xs",
  "bg-transparent text-foreground-inverse text-button underline underline-offset-3",
  "cursor-pointer",
  "outline-none focus-visible:outline-2 focus-visible:outline-foreground-inverse",
].join(" ");

/**
 * Mount once near the root of the app.
 *
 * Sonner styles its own container, so these class names are how our tokens reach
 * it. `unstyled` drops its defaults so the design system owns the appearance
 * rather than layering over a second set of opinions.
 *
 * Toasts carry no status color. The icon and the words say whether it worked, which
 * is why each type gets a glyph here: with the old tone stripe gone, the glyph is
 * what tells a failure from a confirmation without relying on a hue.
 */
export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-right"
      // Long enough to read a sentence, short enough not to linger over the work.
      duration={5000}
      // Beyond three, the stack covers content and none of them get read.
      visibleToasts={3}
      gap={12}
      icons={{
        success: <Icon icon={CheckmarkCircle02Icon} size="md" />,
        error: <Icon icon={Alert02Icon} size="md" />,
        warning: <Icon icon={Alert02Icon} size="md" />,
        info: <Icon icon={InformationCircleIcon} size="md" />,
        loading: <Spinner size="md" decorative />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: toastClass,
          title: "font-medium",
          description: "text-xs opacity-80",
          actionButton: actionClass,
          cancelButton: actionClass,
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
