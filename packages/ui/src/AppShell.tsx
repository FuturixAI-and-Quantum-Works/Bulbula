import { cn } from "./cn";

/**
 * The dashboard frame: a sidebar beside a header above a scrolling content area.
 *
 * Product-agnostic on purpose. It owns the geometry — how wide the rail is, what
 * scrolls, what stays put, where the content column ends — and knows nothing
 * about what goes in any of the three slots. The nav itself, the workspace
 * switcher, and the user menu all live in the app, because all three know about
 * Bulbula.
 *
 * The layout is a CSS grid rather than a fixed sidebar plus a padded main. That
 * choice is what avoids the bug this kind of shell always ships with: a `fixed`
 * sidebar is out of flow, so the content beside it needs a matching `padding-left`
 * that has to be kept in step with the sidebar's width through every breakpoint
 * and collapse state. Two values that must agree, in two components. A grid
 * column is a single declaration, and the content cannot be under the sidebar
 * because there is no way for it to be.
 *
 * The scroll boundary is also deliberate. The whole page does not scroll; only
 * the content region does. On a screen someone watches for an hour, a sidebar
 * and header that scroll away mean the nav and the live-call context are gone
 * exactly when they are needed, and every visit starts with a scroll back to the
 * top.
 */

export type AppShellProps = {
  /**
   * The persistent sidebar. Rendered in the grid's first column on `md` and up,
   * and not rendered at all below it — the caller supplies a drawer for narrow
   * screens instead. See `collapsed`.
   */
  sidebar: React.ReactNode;
  /** The header bar, spanning the content column only. */
  header: React.ReactNode;
  /** The page itself. */
  children: React.ReactNode;
  /**
   * Narrows the sidebar column to the icon rail width.
   *
   * A width on the grid rather than inside the sidebar, because the content
   * column's width is the same declaration: expressing the collapse inside the
   * sidebar would leave the grid holding a stale track size and the two would
   * disagree mid-transition.
   */
  collapsed?: boolean;
  /**
   * The id the skip link targets, placed on the scrolling content region.
   * Defaults to `main-content`.
   */
  contentId?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function AppShell({
  sidebar,
  header,
  children,
  collapsed = false,
  contentId = "main-content",
  className,
}: AppShellProps) {
  return (
    <div
      className={cn(
        // `h-dvh` with `overflow-hidden`, not `min-h-dvh`: the frame is exactly
        // the viewport and never scrolls itself, which is what lets the content
        // region below own the only scrollbar. `dvh` rather than `vh` because
        // mobile Safari's `100vh` includes browser chrome, which would push the
        // bottom of the frame off screen.
        "h-dvh overflow-hidden",
        "grid",
        // One column below `md`. The sidebar is not in the grid there at all, so
        // a track for it would leave a permanent empty gutter.
        "grid-cols-1",
        // Sidebar track, then everything else. `minmax(0, 1fr)` rather than `1fr`
        // is what stops a wide table or a long unbroken id in the content
        // pushing the whole grid wider than the viewport: a bare `1fr` track has
        // an automatic minimum of its content's size, so the column refuses to
        // shrink and the *page* gets a horizontal scrollbar. The most common
        // overflow bug in a shell like this, and it reads as a page bug.
        collapsed
          ? "md:grid-cols-[var(--spacing-sidebar-collapsed)_minmax(0,1fr)]"
          : "md:grid-cols-[var(--spacing-sidebar)_minmax(0,1fr)]",
        // Header row, then content. `minmax(0, 1fr)` for the same reason as the
        // column: a bare `1fr` row would grow to its content's height and defeat
        // the internal scroll.
        "grid-rows-[var(--spacing-header)_minmax(0,1fr)]",
        "bg-background",
        className,
      )}
    >
      {/*
        Spans both rows so the sidebar runs the full height, with the header
        starting to its right. The alternative — header across the top, sidebar
        below — makes the workspace switcher sit in a narrow column and reads as
        a marketing site rather than a tool.

        Hidden below `md` rather than squeezed to a rail: a permanent rail on a
        390px screen costs a sixth of the width and every label with it. The
        caller renders a drawer there instead.
      */}
      <div className="hidden md:block md:row-span-2 min-w-0 border-e border-e-border-default bg-background">
        {sidebar}
      </div>

      {/*
        `sticky` inside the grid cell rather than `fixed`, so it keeps the
        column's width automatically. A fixed header would need its own left
        offset matching the sidebar, which is the pair of values the grid exists
        to avoid.
      */}
      <div className="min-w-0 border-b border-b-border-default bg-background">{header}</div>

      {/*
        The only scrolling region.

        `tabIndex={-1}` is what makes the skip link work. Without it the browser
        scrolls to this element but leaves focus on the link, so the next Tab
        press continues into the nav — the user lands in the right place visually
        and the wrong place for the keyboard.

        `overscroll-contain` stops a scroll that reaches the bottom of a call
        list from continuing into the page behind it, which on a trackpad reads
        as the whole app bouncing.
      */}
      <main
        id={contentId}
        tabIndex={-1}
        className={cn(
          "min-w-0 overflow-y-auto overscroll-contain",
          "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        )}
      >
        {children}
      </main>
    </div>
  );
}
