"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Menu01Icon, SidebarLeftIcon } from "@hugeicons/core-free-icons";
import {
  AppShell,
  Divider,
  Drawer,
  Icon,
  IconButton,
  Row,
  SkipLink,
  Stack,
  Toaster,
  TooltipProvider,
} from "@voxai/ui";
import { SidebarNav } from "./SidebarNav";
import { UserMenu } from "./UserMenu";
import { WorkspaceSwitcher, type WorkspaceOption } from "./WorkspaceSwitcher";

/**
 * The dashboard's chrome, assembled.
 *
 * A client component because three things here are stateful: whether the rail is
 * collapsed, whether the mobile drawer is open, and the active nav item. Every
 * page rendered inside it stays a server component — the shell wraps `children`
 * without reading them, so nothing about this makes the pages client-side.
 *
 * The workspace and user data arrives as props from the layout, which resolved it
 * on the server through `requireWorkspace()`. Fetching it here instead would mean
 * an unauthenticated flash of empty chrome on every page load, and a second
 * source of truth for who the user is.
 */

export type DashboardShellProps = {
  user: { name: string; email: string };
  workspace: WorkspaceOption;
  workspaces: readonly WorkspaceOption[];
  /** Whether this user reaches owner-only settings. Resolved from their role. */
  canAdminister: boolean;
  children: React.ReactNode;
};

/** The id the skip link targets, and the content region that carries it. */
const CONTENT_ID = "main-content";

export function DashboardShell({
  user,
  workspace,
  workspaces,
  canAdminister,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  /*
    The drawer's trigger, so focus can be put back on it when the drawer closes.
    See the note at the trigger itself: Radix cannot do this for us here, because the
    button lives in the header rather than inside the drawer's own subtree.
  */
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);

  /*
    Close the drawer when the route changes.

    The nav items close it themselves via `onNavigate`, so this is the case they
    miss: a browser back button, a redirect from a server component, or a link
    inside page content. Leaving the drawer open over a page the user has already
    navigated to means the panel covers the thing they asked for.
  */
  useEffect(() => {
    setIsDrawerOpen(false);
  }, [pathname]);

  return (
    // One provider near the root, so a pointer moving between two neighbouring
    // icon buttons shows the second tooltip immediately rather than waiting out
    // the delay again.
    <TooltipProvider>
      {/*
        First in the DOM, so it is the first thing a Tab press reaches. Its target
        carries `tabIndex={-1}`, which `AppShell` sets on the content region —
        without that the browser scrolls but leaves focus behind, and the next Tab
        continues into the nav.
      */}
      <SkipLink targetId={CONTENT_ID} />

      <AppShell
        collapsed={isCollapsed}
        contentId={CONTENT_ID}
        sidebar={
          <Stack gap="none" className="h-full overflow-y-auto overscroll-contain">
            {/*
              The switcher sits at the top of the sidebar rather than in the
              header. Which workspace you are in is the frame for everything in the
              nav below it — the agents, the calls, the numbers are all its own —
              so it reads as the label on that column. In the header it would sit
              beside the page title and imply it scopes the page instead.
            */}
            <Row
              gap="none"
              wrap={false}
              className="shrink-0 p-2 min-h-header items-center border-b border-b-border-subtle"
            >
              <WorkspaceSwitcher active={workspace} options={workspaces} collapsed={isCollapsed} />
            </Row>

            <SidebarNav collapsed={isCollapsed} />

            {/*
              The collapse control is pinned to the bottom, away from the nav
              items. Beside them it would be a fourteenth thing that looks like a
              destination, and `mt-auto` keeps it at the foot of a short nav
              without a spacer element.
            */}
            <Stack gap="none" className="mt-auto shrink-0 p-2">
              <Divider className="mb-2" subtle />
              <Row gap="none" justify={isCollapsed ? "center" : "start"} wrap={false}>
                <IconButton
                  label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                  icon={<Icon icon={SidebarLeftIcon} size="md" />}
                  size="sm"
                  variant="ghost"
                  // `aria-expanded` on the button that controls the region, so the
                  // state is announced rather than only visible in the icon.
                  aria-expanded={!isCollapsed}
                  onClick={() => setIsCollapsed((collapsed) => !collapsed)}
                />
              </Row>
            </Stack>
          </Stack>
        }
        header={
          <Row
            gap="sm"
            align="center"
            justify="between"
            wrap={false}
            className="h-full px-3 md:px-4"
          >
            <Row gap="sm" align="center" wrap={false} className="min-w-0">
              {/*
                The drawer trigger, below `md` only. Above that the sidebar is
                permanent and a second way to reach the same nav is clutter.

                `Drawer` is Radix-based, so opening it moves focus into the panel,
                traps focus while open, and closes on Escape or an outside click.

                Focus *returning* here on close is not automatic, and that was a real
                bug rather than a theoretical one: Radix restores focus only to its own
                `Dialog.Trigger`, and this button is in the header while the drawer is
                rendered further down. Measured after Escape, `document.activeElement`
                was `BODY`, which sends a keyboard user back to the top of the page.
                Hence the ref, which `Drawer` focuses explicitly.
              */}
              <IconButton
                ref={drawerTriggerRef}
                label="Open navigation"
                icon={<Icon icon={Menu01Icon} size="md" />}
                variant="ghost"
                size="sm"
                aria-expanded={isDrawerOpen}
                aria-controls="mobile-nav-drawer"
                onClick={() => setIsDrawerOpen(true)}
                className="md:hidden"
              />
            </Row>

            <Row gap="sm" align="center" wrap={false} className="shrink-0">
              <UserMenu name={user.name} email={user.email} canAdminister={canAdminister} />
            </Row>
          </Row>
        }
      >
        {children}
      </AppShell>

      {/*
        The mobile nav, as an overlay rather than a squeezed rail. At 390px a
        permanent 56px rail costs a seventh of the width and every label with it,
        so below `md` the nav is on demand and gets the full panel.

        `hideTitle`: the panel is a list of destinations under the workspace name,
        which says what it is to anyone who can see it. The title stays as the
        accessible name, which is what labels the focus trap.
      */}
      <Drawer
        open={isDrawerOpen}
        onOpenChange={setIsDrawerOpen}
        title="Navigation"
        hideTitle
        side="start"
        restoreFocusTo={drawerTriggerRef}
        // Only ever mounted below `md`, so it cannot be left open behind a
        // viewport resize into the permanent sidebar.
        className="md:hidden"
      >
        <Stack gap="none" id="mobile-nav-drawer">
          <Row
            gap="none"
            wrap={false}
            className="shrink-0 p-2 min-h-header items-center border-b border-b-border-subtle"
          >
            <WorkspaceSwitcher active={workspace} options={workspaces} />
          </Row>
          {/*
            `onNavigate` closes the drawer on tap. Without it the panel stays over
            the page the user just asked for, and on a phone that reads as the tap
            not having worked.
          */}
          <SidebarNav onNavigate={() => setIsDrawerOpen(false)} />
        </Stack>
      </Drawer>

      {/* Mounted once, at the root of the authenticated app. */}
      <Toaster />
    </TooltipProvider>
  );
}
