"use client";

import {
  Alert02Icon,
  Cancel01Icon,
  ExclamationMarkIcon,
  InformationCircleIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { Toaster as SonnerToaster, toast as sonnerToast } from "sonner";
import { buttonVariants } from "./Button";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { iconButtonVariants } from "./IconButton";
import { IconDisc } from "./IconDisc";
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
 * window blur so a toast is not lost while the user is elsewhere, swipe to
 * dismiss, and a stack that fans open on hover.
 *
 * ## The look
 *
 * A raised card, the same family as `Callout` and `Card`: a surface, a hairline, the
 * toast radius and the floating-layer shadow. The status is carried by a tinted disc
 * (`IconDisc`) at the head of the card and by the words, never by tinting the card:
 * a tinted card is a `Callout`, which is the persistent version of this. Saffron and
 * teal never appear here, since those mean voice and a live call.
 */

/**
 * Errors and warnings must be read, often while the user looks elsewhere, so they stay
 * twice as long as a confirmation, and so does any toast that offers an action. Finite on
 * purpose: a toast that never leaves is a banner. A caller can pass `duration: Infinity`.
 */
const QUICK_DURATION = 5000;
const ATTENTION_DURATION = 10000;

/**
 * The card, as Sonner's `li`.
 *
 * Sonner's own stylesheet is injected unlayered, so it beats any Tailwind utility of
 * the same property however specific the utility is. Everything below that Sonner also
 * sets (its transitions, its focus ring) carries `!` for that reason, and only those:
 * layout and colour are properties Sonner leaves alone when `unstyled`.
 *
 * Motion is on the theme's scale: the normal duration in, the exit duration out,
 * `ease-out` both ways. Under `prefers-reduced-motion` the transition keeps only
 * opacity, so the toast fades instead of sliding; `theme.css` exempts this one element
 * from the global rule that would otherwise stop the fade too. Under it a toast leaving
 * also stays where it is while it fades, rather than sliding away. A stacked toast
 * behind the front one hides its content, as Sonner's own styled mode does, so text
 * does not show through the strip of card that peeks out above the front one.
 *
 * A grid, not a row, so the close button and a button under the message land in the
 * right cells whatever order Sonner emits them in (the close button comes first in
 * the DOM). The first column is `auto` and empty for a plain message, which has no
 * disc, so it collapses to nothing.
 */
const toastClass = [
  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-start",
  "w-toast p-3",
  "bg-surface-raised text-foreground border border-border-default rounded-md shadow-lg",
  "font-sans text-base",
  "transition-[transform,opacity,height,box-shadow]! duration-normal! ease-out!",
  "data-[removed=true]:duration-exit-normal!",
  "motion-reduce:transition-[opacity]!",
  "motion-reduce:data-[removed=true]:data-[front=true]:[--y:translateY(0)]!",
  "motion-reduce:data-[removed=true]:data-[front=false]:data-[expanded=true]:[--y:translateY(calc(var(--lift)*var(--offset)))]!",
  "data-[expanded=false]:data-[front=false]:*:opacity-0",
  // Sonner transitions every child's opacity over 400ms, which would replace the
  // hover colour transition on the two buttons.
  "*:transition-[opacity,background-color,color,box-shadow,translate]! *:duration-fast!",
  "focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-ring!",
  "focus-visible:shadow-lg!",
].join(" ");

/**
 * The disc sits in the first column, one disc wide, with the same gap the title would
 * leave. `relative` is what the loading spinner centres itself inside.
 */
const iconClass = "relative size-8 shrink-0 col-start-1 row-start-1 me-3";

/**
 * The words. The title's line height plus this padding comes to the disc's height, so a
 * one-line toast centres on its disc and a two-line one hangs from the top of it.
 */
const contentClass = "col-start-2 row-start-1 flex min-w-0 flex-col gap-0.5 py-1.5";

/**
 * The close button is `IconButton`'s ghost variant, so it takes that primitive's hit
 * area, hover and focus ring rather than a copy of them. Sonner owns the element, which
 * is why it is classes here and not the component.
 */
const closeClass = cn(
  iconButtonVariants({ variant: "ghost", size: "sm" }),
  "col-start-3 row-start-1 ms-2 -me-1",
);

/** The one action, under the message and level with it: a small secondary pill. */
const actionClass = cn(
  buttonVariants({ variant: "secondary", size: "sm" }),
  "col-start-2 row-start-2 mt-2 justify-self-start",
);

/**
 * A distinct glyph per status, so a failure and a warning differ by shape and not only
 * by the hue of their disc: a tick, an exclamation mark, a triangle, a circled "i". The
 * disc is already round, so a glyph drawn inside its own circle would be a ring in a ring.
 */
const statusIcons = {
  success: <IconDisc tone="success" size="sm" icon={<Icon icon={Tick02Icon} size="sm" />} />,
  error: <IconDisc tone="danger" size="sm" icon={<Icon icon={ExclamationMarkIcon} size="sm" />} />,
  warning: <IconDisc tone="warning" size="sm" icon={<Icon icon={Alert02Icon} size="sm" />} />,
  info: <IconDisc tone="info" size="sm" icon={<Icon icon={InformationCircleIcon} size="sm" />} />,
  loading: <IconDisc size="sm" icon={<Spinner size="sm" decorative />} />,
  close: <Icon icon={Cancel01Icon} size="sm" />,
};

/**
 * The phone gutter: four of the theme's spacing units, which is 16px. Read from the
 * theme's own unit so it moves with the rest of the page margins.
 */
const GUTTER = "calc(var(--spacing) * 4)";

/**
 * Below 600px Sonner stretches the stack to the viewport less these offsets, which is
 * the bottom-centre full-width toast a phone wants. The bottom adds the safe-area inset,
 * which is zero while the page keeps out of the home indicator's way, as it does now, and
 * keeps the toast clear of it if the page ever draws behind it with `viewport-fit=cover`.
 */
const PHONE_OFFSET = {
  top: GUTTER,
  left: GUTTER,
  right: GUTTER,
  bottom: `calc(env(safe-area-inset-bottom) + ${GUTTER})`,
};

export type ToasterProps = {
  /**
   * Keeps the whole stack open instead of folding it to the front card. For a gallery
   * that has to show every toast at once; the app leaves it off, so the stack fans open
   * on hover like Sonner's own.
   */
  isExpanded?: boolean;
  /** How many toasts show before older ones tuck behind. Beyond three they cover content. */
  maxVisible?: number;
};

/**
 * Mount once near the root of the app.
 *
 * Sonner styles its own container, so these class names are how our tokens reach
 * it. `unstyled` drops its defaults so the design system owns the appearance
 * rather than layering over a second set of opinions.
 */
export function Toaster({ isExpanded = false, maxVisible = 3 }: ToasterProps) {
  return (
    <SonnerToaster
      position="bottom-right"
      expand={isExpanded}
      visibleToasts={maxVisible}
      closeButton
      // Sonner takes the gap between stacked toasts as a pixel count, not a class.
      gap={12}
      mobileOffset={PHONE_OFFSET}
      icons={statusIcons}
      toastOptions={{
        unstyled: true,
        closeButtonAriaLabel: "Dismiss notification",
        classNames: {
          toast: toastClass,
          icon: iconClass,
          content: contentClass,
          title: "text-sm font-medium text-foreground",
          description: "text-sm text-muted-foreground",
          actionButton: actionClass,
          closeButton: closeClass,
          // The spinner fading out as a promise settles.
          loader: "transition-[opacity,transform]! duration-normal!",
        },
      }}
    />
  );
}

export type ToastOptions = {
  /** Secondary line under the message. */
  description?: string;
  /** A single follow-up action, for example "Undo" or "Retry". Dismisses the toast after. */
  action?: { label: string; onClick: () => void };
  /**
   * How long it stays, in milliseconds, replacing the default for its tone.
   * `Infinity` keeps it until the user dismisses it.
   */
  duration?: number;
};

/**
 * What Sonner is given for a tone: the caller's own duration if there is one, else the
 * tone's, lengthened when the toast offers an action to take.
 */
function settings(options: ToastOptions | undefined, fallbackDuration: number): ToastOptions {
  const duration =
    options?.duration ??
    (options?.action === undefined
      ? fallbackDuration
      : Math.max(fallbackDuration, ATTENTION_DURATION));
  return { ...options, duration };
}

/**
 * Shows a toast. Each tone returns the toast's id, for `toast.dismiss`.
 *
 * Wrapped rather than re-exported so the app has one import for notifications
 * and Sonner stays swappable, and so the tone vocabulary matches the rest of the
 * design system instead of the library's.
 */
export const toast = {
  success: (message: string, options?: ToastOptions) =>
    sonnerToast.success(message, settings(options, QUICK_DURATION)),
  error: (message: string, options?: ToastOptions) =>
    sonnerToast.error(message, settings(options, ATTENTION_DURATION)),
  warning: (message: string, options?: ToastOptions) =>
    sonnerToast.warning(message, settings(options, ATTENTION_DURATION)),
  info: (message: string, options?: ToastOptions) =>
    sonnerToast.info(message, settings(options, QUICK_DURATION)),
  /**
   * A plain note with no status: no disc, just the words. For something that is neither
   * a result nor a problem, such as "Copied to your clipboard".
   */
  message: (message: string, options?: ToastOptions) =>
    sonnerToast.message(message, settings(options, QUICK_DURATION)),
  /**
   * A spinner that stays until it is dismissed or replaced. Prefer `promise`, which
   * ends the spinner for you; use this when the end of the work is somewhere else.
   */
  loading: (message: string, options?: ToastOptions) => sonnerToast.loading(message, options),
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
    void sonnerToast.promise(promise, {
      loading: messages.loading,
      // The extended form, to set the stay a plain string cannot: Sonner's own default is
      // not ours.
      success: { message: messages.success, duration: QUICK_DURATION },
      error: { message: messages.error, duration: ATTENTION_DURATION },
    });
  },
  dismiss: (id?: string | number): void => {
    sonnerToast.dismiss(id);
  },
};
