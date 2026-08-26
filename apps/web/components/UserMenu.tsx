"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Logout01Icon, Settings02Icon, UserCircleIcon } from "@hugeicons/core-free-icons";
import {
  Icon,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Row,
  Stack,
  Text,
  toast,
  TriggerButton,
} from "@voxai/ui";
import { signOut } from "../lib/auth-client";

/**
 * The signed-in user's account menu.
 *
 * Small on purpose. A user menu accumulates every link nobody could place
 * elsewhere, and then nobody can find anything in it. The account itself and the
 * way out are the two things that genuinely belong here; workspace settings are in
 * the nav where they can be linked to and bookmarked.
 */

export type UserMenuProps = {
  name: string;
  email: string;
  /** Whether this user may reach the workspace's owner-only settings. */
  canAdminister: boolean;
};

export function UserMenu({ name, email, canAdminister }: UserMenuProps) {
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = useState(false);

  async function handleSignOut(): Promise<void> {
    setIsSigningOut(true);

    const result = await signOut();

    if (result.error !== null) {
      // A sign-out that failed silently is genuinely dangerous: the user walks
      // away from a shared machine believing the session is closed.
      setIsSigningOut(false);
      toast.error("Could not sign out", {
        description: result.error.message ?? "Check your connection and try again.",
      });
      return;
    }

    // `push` rather than `refresh`: the session is gone, so every dashboard route
    // would now redirect anyway, and going straight to sign-in avoids a flash of
    // the shell mid-redirect. The pending state stays set, because the navigation
    // unmounts this component.
    router.push("/sign-in");
  }

  return (
    <Menu
      label="Account"
      // Anchored to the trailing edge, where this control sits in the header. A
      // `start`-aligned menu would open off the right of the viewport.
      align="end"
      trigger={
        <TriggerButton
          // Both name and email, because a user with two accounts on the same
          // product cannot tell them apart by name alone, and the avatar shows
          // neither.
          label={`Account: ${name}, ${email}`}
          aria-busy={isSigningOut || undefined}
          // `w-auto` overrides the primitive's full-width default: in a header the
          // trigger should hug its content rather than push the row apart. A
          // layout adjustment, which §2 permits.
          className="w-auto"
        >
          <Row
            gap="none"
            align="center"
            justify="center"
            wrap={false}
            className="shrink-0 size-7 rounded-full bg-accent-subtle text-accent-foreground"
          >
            <Icon icon={UserCircleIcon} size="sm" />
          </Row>
          {/*
            The name is hidden below `sm` rather than truncated: on a 390px header
            the workspace name already competes with the menu button, and an avatar
            alone is unambiguous once the accessible name carries the detail.
          */}
          <Text as="span" size="sm" weight="medium" truncate className="hidden sm:block min-w-0">
            {name}
          </Text>
        </TriggerButton>
      }
    >
      <MenuLabel>Signed in as</MenuLabel>
      {/*
        Not a `MenuItem`: this is information, not an action, and making it
        focusable would put a stop in the keyboard path that does nothing when
        activated. `px-2` matches the rows' padding so the text lines up with them.
      */}
      <Stack gap="none" className="px-2 pb-2">
        <Text size="sm" weight="medium" truncate>
          {name}
        </Text>
        <Text size="xs" tone="muted" truncate>
          {email}
        </Text>
      </Stack>

      <MenuSeparator />

      {canAdminister ? (
        <MenuItem
          as={Link}
          href="/settings/workspace"
          icon={<Icon icon={Settings02Icon} size="sm" />}
        >
          Workspace settings
        </MenuItem>
      ) : null}

      <MenuItem
        onSelect={() => void handleSignOut()}
        icon={<Icon icon={Logout01Icon} size="sm" />}
        danger
        disabled={isSigningOut}
      >
        {isSigningOut ? "Signing out…" : "Sign out"}
      </MenuItem>
    </Menu>
  );
}
