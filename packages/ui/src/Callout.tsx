import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./cn";
import { Stack } from "./Stack";
import { Text } from "./Text";

/**
 * A persistent block of explanation attached to the content it concerns.
 *
 * Distinct from `Toast`, and the distinction matters: a toast disappears on a timer
 * and can be missed entirely, so it is only ever right for confirming something that
 * worked. A callout is for a fact the user needs while they are looking at the screen
 * — a legal constraint on when calls may be placed, a provider that cannot provision
 * numbers, a file type the ingester refuses. None of those is transient, and none
 * belongs in a tooltip either, since a fact nobody hovers is a fact nobody reads.
 *
 * ## Why the tone does not carry the meaning alone
 *
 * Each tone pairs a tinted surface with a border *and* a required `title`, so the
 * severity survives greyscale and a color deficiency. A `danger` callout with no
 * title would be a red box, which tells a colorblind user only that something is
 * different. `AGENTS.md` §8.
 */

const callout = cva("rounded-md border p-3", {
  variants: {
    tone: {
      /** Neutral context: how something works, what a field affects. */
      info: "bg-info-subtle border-info-border",
      /** A constraint or a caveat the user should act on before continuing. */
      warning: "bg-warning-subtle border-warning-border",
      /** Something failed and the reason is here. */
      danger: "bg-danger-subtle border-danger-border",
      /** Something worked, stated persistently rather than as a toast. */
      success: "bg-success-subtle border-success-border",
    },
  },
  defaultVariants: { tone: "info" },
});

export type CalloutTone = NonNullable<VariantProps<typeof callout>["tone"]>;

/**
 * Title ink per tone.
 *
 * A separate map rather than a `cva` variant because it pairs with the surface above
 * and is written out in full: `` `text-${tone}-foreground` `` would never appear
 * literally in the source, so Tailwind's scanner would emit nothing and every title
 * would fall back to the inherited color. The trap in `AGENTS.md` §3.
 */
const titleTone = {
  info: "text-info-foreground",
  warning: "text-warning-foreground",
  danger: "text-danger-foreground",
  success: "text-success-foreground",
} satisfies Record<CalloutTone, string>;

export type CalloutProps = {
  /**
   * The point, in one line. Required: it is what carries the severity for a reader
   * who cannot see the tone, and a callout whose message is only in its body forces
   * everyone to read the whole thing to find out whether it matters.
   */
  title: string;
  /** The detail. Body text, so it may be a couple of sentences. */
  children?: React.ReactNode;
  tone?: CalloutTone;
  /** A glyph before the title. Decorative; the title carries the meaning. */
  icon?: React.ReactNode;
  /** A single action, such as a link to the settings page that fixes this. */
  action?: React.ReactNode;
  /**
   * Announces the callout the moment it appears, for one that reports the result of
   * something the user just did. Off by default: a live region that exists from
   * first render is announced on mount by some screen readers, which is noise for a
   * callout that is merely explaining the screen.
   */
  live?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function Callout({
  title,
  children,
  tone = "info",
  icon,
  action,
  live = false,
  className,
}: CalloutProps) {
  return (
    <div
      className={cn(callout({ tone }), className)}
      // `alert` only when the callout reports a result, per the note on `live`.
      role={live ? "alert" : undefined}
    >
      {/*
        The icon sits outside the text column rather than inline with the title, so a
        title that wraps to two lines keeps its glyph beside the first line instead of
        pushing it to the middle. `Row` would centre it.
      */}
      <div className="flex items-start gap-2 min-w-0">
        {icon === undefined ? null : (
          <span aria-hidden="true" className={cn("inline-flex shrink-0 mt-px", titleTone[tone])}>
            {icon}
          </span>
        )}
        <Stack gap="xs" className="grow">
          <Text size="sm" weight="semibold" tone="inherit" className={titleTone[tone]}>
            {title}
          </Text>
          {children === undefined ? null : (
            // `muted` rather than the tone's own ink: a whole paragraph in danger red
            // is harder to read than the same paragraph in body color, and the title
            // above has already established the severity.
            <Text as="div" size="sm" tone="muted">
              {children}
            </Text>
          )}
          {action === undefined ? null : <div className="flex flex-wrap gap-2 mt-1">{action}</div>}
        </Stack>
      </div>
    </div>
  );
}
