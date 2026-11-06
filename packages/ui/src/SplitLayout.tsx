import { cn } from "./cn";

/**
 * A long form beside a summary that stays in view while the form scrolls: the page of a
 * thing being made, with what it will look like next to it.
 *
 * One column below `xl`, with the summary after the form, because a sticky card that
 * rides along on a phone would cover the field being typed in. From `xl` the summary takes
 * a fixed column on the right and sticks to the top of the scrolling content region.
 *
 * The summary is a labelled `aside`, so a screen reader can jump to it or past it.
 */

export type SplitLayoutProps = {
  /** The form: what the page is for. */
  children: React.ReactNode;
  /** The summary beside it. */
  aside: React.ReactNode;
  /** The summary region's accessible name. */
  asideLabel: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function SplitLayout({ children, aside, asideLabel, className }: SplitLayoutProps) {
  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-1 items-start gap-8",
        "xl:grid-cols-[minmax(0,1fr)_var(--container-summary)] xl:gap-12",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col gap-6">{children}</div>
      <aside aria-label={asideLabel} className="min-w-0 xl:sticky xl:top-6">
        {aside}
      </aside>
    </div>
  );
}
