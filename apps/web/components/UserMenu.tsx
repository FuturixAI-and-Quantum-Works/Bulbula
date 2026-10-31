"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ComputerIcon,
  Logout01Icon,
  Moon02Icon,
  Settings02Icon,
  Sun01Icon,
} from "@hugeicons/core-free-icons";
import {
  Avatar,
  Icon,
  type IconSvgElement,
  Menu,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  Stack,
  Text,
  toast,
  TriggerButton,
} from "@voxai/ui";
import { signOut } from "../lib/auth-client";
import type { ThemePreference } from "../lib/theme";
import { saveThemePreference, useThemePreference } from "../lib/use-theme-preference";

const THEME_OPTIONS = [
  { value: "system", label: "System", icon: ComputerIcon },
  { value: "light", label: "Light", icon: Sun01Icon },
  { value: "dark", label: "Dark", icon: Moon02Icon },
] satisfies readonly { value: ThemePreference; label: string; icon: IconSvgElement }[];

function handleThemeChange(next: ThemePreference): void {
  if (!saveThemePreference(next)) {
    // Without storage the choice cannot survive a reload, and the init script
    // reads storage, so it would not apply either. Say so instead of leaving a
    // radio that does nothing.
    toast.error("Could not save your theme", {
      description: "Your browser is blocking local storage, so the choice cannot be remembered.",
    });
  }
}

/**
 * The signed-in user's account menu, opened from the row at the foot of the sidebar.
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
  /** Avatar only, for the collapsed rail. The menu then opens to the side, clear of the rail. */
  collapsed?: boolean;
};

export function UserMenu({ name, email, canAdminister, collapsed = false }: UserMenuProps) {
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const themePreference = useThemePreference();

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
      // Above the row, which sits at the bottom of the screen: a menu opened downward
      // would be flipped by the collision handling anyway. Beside it on the rail, where
      // a menu above a 48px column would be cut to the column's width.
      side={collapsed ? "right" : "top"}
      align={collapsed ? "end" : "start"}
      trigger={
        <TriggerButton
          // Both name and email, because a user with two accounts on the same
          // product cannot tell them apart by name alone, and the collapsed row
          // shows neither.
          label={`Account: ${name}, ${email}`}
          aria-busy={isSigningOut || undefined}
          compact={collapsed}
        >
          {/* The name and email are beside it, or in the trigger's label when collapsed. */}
          <Avatar name={name} decorative />
          {collapsed ? null : (
            <Stack gap="none" className="min-w-0 grow">
              <Text as="span" size="sm" truncate>
                {name}
              </Text>
              <Text as="span" size="xs" tone="subtle" truncate>
                {email}
              </Text>
            </Stack>
          )}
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

      <MenuLabel>Theme</MenuLabel>
      <MenuRadioGroup label="Theme" value={themePreference} onValueChange={handleThemeChange}>
        {THEME_OPTIONS.map((option) => (
          <MenuRadioItem
            key={option.value}
            value={option.value}
            icon={<Icon icon={option.icon} size="sm" />}
          >
            {option.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>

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
