import Link from "next/link";
import { LinkTabs } from "@voxai/ui";

/**
 * The sections of Settings, shown under each page's title: Workspace and Usage.
 *
 * Settings has no landing page of its own, so this row is how a person moves between its
 * two pages. Each is a real link, and the current one is marked for assistive technology.
 */

export type SettingsSection = "workspace" | "usage";

export function SettingsTabs({ current }: { current: SettingsSection }) {
  return (
    <LinkTabs
      label="Settings sections"
      as={Link}
      items={[
        { href: "/settings/workspace", label: "Workspace", current: current === "workspace" },
        { href: "/settings/usage", label: "Usage", current: current === "usage" },
      ]}
    />
  );
}
