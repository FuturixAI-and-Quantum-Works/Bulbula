"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown01Icon,
  Building01Icon,
  PlusSignIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import {
  Avatar,
  Icon,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Row,
  Spinner,
  Text,
  toast,
  TriggerButton,
} from "@voxai/ui";
import { organization } from "../lib/auth-client";

/**
 * Switches which workspace the session is scoped to.
 *
 * The important thing here is that a workspace is not a URL parameter. Better
 * Auth tracks the active organization on the session, so switching is a server
 * round trip that changes the session, not a client-side filter. That is a
 * security property rather than a style choice: an id in the URL is something a
 * user can edit, and every query would then have to re-verify membership. See the
 * note in `lib/session.ts`.
 *
 * Because the switch changes what the server returns for the current path, it is
 * followed by `router.refresh()`. Without it the user sees the previous
 * workspace's agents under the new workspace's name, which is the most alarming
 * possible bug in a multi-tenant product even though nothing has actually leaked.
 */

export type WorkspaceOption = {
  /** The Better Auth organization id, which is what `setActive` takes. */
  organizationId: string;
  name: string;
  slug: string;
};

export type WorkspaceSwitcherProps = {
  /** The workspace currently in scope. */
  active: WorkspaceOption;
  /** Every workspace the signed-in user belongs to, including the active one. */
  options: readonly WorkspaceOption[];
  /** Icon-only, for the collapsed sidebar rail. */
  collapsed?: boolean;
};

export function WorkspaceSwitcher({ active, options, collapsed = false }: WorkspaceSwitcherProps) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);

  async function switchTo(organizationId: string): Promise<void> {
    // Selecting the workspace already in scope is a no-op, not a round trip.
    // Worth the check because it is the most likely thing to click: the active
    // row is the one carrying the check mark and the one the eye lands on.
    if (organizationId === active.organizationId) return;

    setPendingId(organizationId);

    const result = await organization.setActive({ organizationId });

    if (result.error !== null) {
      // A failed switch has to say so. Silently staying put looks identical to a
      // switch that worked, and the user would go on to read another workspace's
      // numbers as this one's.
      setPendingId(null);
      toast.error("Could not switch workspace", {
        description: result.error.message ?? "Try again in a moment.",
      });
      return;
    }

    // `refresh` rather than a push: the user stays on the page they were on, and
    // every server component on it re-renders against the new session. The
    // pending state is deliberately not cleared — the refresh replaces this
    // component, and clearing it first would flash the old workspace's name.
    router.refresh();
  }

  const isSwitching = pendingId !== null;

  return (
    <Menu
      label="Workspace"
      align="start"
      matchTriggerWidth={!collapsed}
      trigger={
        /*
          `TriggerButton` rather than `Button`: the trigger is a composite of the
          workspace's icon, its name, and a chevron, and `Button` is built for a
          single centered label at a fixed control height. See that primitive's
          own note for why the composite case earned its own primitive instead of
          a `className` fighting `Button`'s padding.
        */
        <TriggerButton
          // The name is on the trigger rather than left to the visible text, so
          // it announces as "Acme workspace, menu" rather than leaving the user
          // to infer what the name refers to.
          label={`${active.name} workspace`}
          aria-busy={isSwitching || undefined}
          compact={collapsed}
          // A bordered row: the workspace is the one thing in the sidebar you can
          // change, so it is drawn like a field and not like a destination.
          outlined
        >
          {/* The name is beside it, or in the trigger's own label when collapsed. */}
          <Avatar subject="workspace" size="sm" name={active.name} decorative />

          {collapsed ? null : (
            <>
              {/*
                `min-w-0` on the growing column and `truncate` on the text: a long
                workspace name has to cut off rather than push the chevron out of
                the sidebar. Without the `min-w-0` the flex child refuses to
                shrink below its content and the truncate never fires — the single
                most common truncation bug there is.
              */}
              <Text as="span" size="md" weight="medium" truncate className="min-w-0 grow">
                {active.name}
              </Text>
              {isSwitching ? (
                <Spinner size="sm" tone="muted" label="Switching workspace" />
              ) : (
                <Icon icon={ArrowDown01Icon} size="sm" className="text-subtle-foreground" />
              )}
            </>
          )}
        </TriggerButton>
      }
    >
      <MenuLabel>Workspaces</MenuLabel>

      {options.map((option) => {
        const isActive = option.organizationId === active.organizationId;
        return (
          <MenuItem
            key={option.organizationId}
            onSelect={() => void switchTo(option.organizationId)}
            icon={<Icon icon={Building01Icon} size="sm" />}
            // The check mark is the visual cue; `aria-checked` would be wrong
            // here because these are actions rather than a radio group, so the
            // active row also gets a hidden word in its trailing slot.
            trailing={
              isActive ? (
                <Row gap="none" align="center" wrap={false} className="text-accent-foreground">
                  <Icon icon={Tick02Icon} size="sm" label="Current workspace" />
                </Row>
              ) : undefined
            }
          >
            {option.name}
          </MenuItem>
        );
      })}

      <MenuSeparator />

      <MenuItem
        // Not onboarding, which only bootstraps a first workspace and sends anyone
        // who already has one away. This page creates another, set up from this one.
        as="a"
        href="/workspaces/new"
        icon={<Icon icon={PlusSignIcon} size="sm" />}
      >
        New workspace
      </MenuItem>
    </Menu>
  );
}
