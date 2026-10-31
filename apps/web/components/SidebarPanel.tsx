"use client";

import { Divider, Row, Stack } from "@voxai/ui";
import { ProductMark } from "./ProductMark";
import { SidebarNav } from "./SidebarNav";
import { UserMenu } from "./UserMenu";
import { WorkspaceSwitcher, type WorkspaceOption } from "./WorkspaceSwitcher";

/**
 * What the sidebar holds, top to bottom, for the persistent column and the mobile
 * drawer alike.
 *
 * The logo, then the workspace you are in as a bordered row, then the nav, then the
 * account at the foot. The workspace sits above the nav because it frames everything
 * under it: a call count or an agent list means nothing until you know whose it is.
 * The account sits at the foot because it is changed least and wanted most rarely,
 * and a phone has no header slot to spare for it.
 *
 * One component for both containers, so the drawer cannot drift from the rail: the
 * two used to be written out twice and had already disagreed about where the
 * workspace went.
 */

export type SidebarPanelProps = {
  user: { name: string; email: string };
  workspace: WorkspaceOption;
  workspaces: readonly WorkspaceOption[];
  /** Whether this user reaches owner-only settings. */
  canAdminister: boolean;
  /** Calls connected right now, drawn beside Calls. */
  liveCalls: number;
  /** Icon-only rail. */
  collapsed?: boolean;
  /** Called when any link in the panel is followed, so the drawer can close. */
  onNavigate?: () => void;
};

export function SidebarPanel({
  user,
  workspace,
  workspaces,
  canAdminister,
  liveCalls,
  collapsed = false,
  onNavigate,
}: SidebarPanelProps) {
  return (
    <Stack
      gap="none"
      // The column scrolls on a short window rather than clipping the account row,
      // which is the one control with no other way in.
      className={
        collapsed
          ? "h-full overflow-y-auto overscroll-contain px-2 py-4"
          : "h-full overflow-y-auto overscroll-contain px-3 py-4"
      }
    >
      <Row
        gap="none"
        align="center"
        justify={collapsed ? "center" : "start"}
        wrap={false}
        className={collapsed ? "shrink-0 pt-1 pb-4" : "shrink-0 px-2 pt-1 pb-4"}
      >
        <ProductMark showName={!collapsed} {...(onNavigate === undefined ? {} : { onNavigate })} />
      </Row>

      <Row gap="none" wrap={false} className="shrink-0 pb-3">
        <WorkspaceSwitcher active={workspace} options={workspaces} collapsed={collapsed} />
      </Row>

      <SidebarNav
        collapsed={collapsed}
        liveCalls={liveCalls}
        {...(onNavigate === undefined ? {} : { onNavigate })}
      />

      <Divider className="mt-2" />
      <Row gap="none" wrap={false} className="shrink-0 pt-2">
        <UserMenu
          name={user.name}
          email={user.email}
          canAdminister={canAdminister}
          collapsed={collapsed}
        />
      </Row>
    </Stack>
  );
}
