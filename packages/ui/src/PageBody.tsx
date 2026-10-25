import { cn } from "./cn";
import { Stack } from "./Stack";

/**
 * The content column inside the shell: a `PageHeader` and whatever the page is.
 *
 * A primitive rather than a class string repeated on every screen, because the
 * measure, the gutters, and the space under the title are one decision about how
 * the product reads, and fourteen pages each writing their own copy of it is
 * fourteen chances for one to drift a step.
 *
 * The measure is capped and centered. On a 27-inch monitor an uncapped dashboard
 * runs a table 2000px wide and the eye loses the row it was following between the
 * name and the cost. `--container-page` is the theme's answer to that.
 *
 * Not part of `AppShell`. Some surfaces are deliberately full-bleed — an agent
 * builder with its own split panes, a live call view — and baking the padding into
 * the shell would mean every one of those fighting to remove it.
 */

export type PageBodyProps = {
  children: React.ReactNode;
  /**
   * Removes the horizontal measure cap, for a page whose content genuinely wants
   * the full width: a wide table, a builder with side-by-side panes.
   */
  wide?: boolean;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function PageBody({ children, wide = false, className }: PageBodyProps) {
  return (
    <Stack
      gap="xl"
      className={cn(
        // Tighter gutters on a phone, where 16px of padding on each side of a
        // 390px screen is already a tenth of the width.
        // A generous top margin, as the ElevenLabs app leaves above its titles, so a
        // page opens with air under the header rather than pressed against it.
        "px-4 py-6 md:px-8 md:pt-12 md:pb-10",
        // `w-full` with `mx-auto`: the column centers within the content region
        // once it hits its cap and fills the region before that.
        "w-full mx-auto",
        wide ? undefined : "max-w-(--container-page)",
        className,
      )}
    >
      {children}
    </Stack>
  );
}
