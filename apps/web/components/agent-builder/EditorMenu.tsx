"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Clock01Icon,
  Copy01Icon,
  Delete02Icon,
  MoreVerticalIcon,
} from "@hugeicons/core-free-icons";
import { Icon, IconButton, Menu, MenuItem, MenuSeparator, toast } from "@voxai/ui";
import { useEditorActions } from "./editor-actions";

/**
 * The editor's overflow menu: earlier versions, a copy of the agent, and retiring it.
 *
 * These are the things that are about the agent rather than about its settings, so they are
 * out of the way of the cards. Duplicating copies the saved version, not the unsaved draft,
 * which the toast says so nobody expects their edits to travel with it.
 */

export type EditorMenuProps = {
  agentId: string;
  agentName: string;
  onOpenVersions: () => void;
  onRetire: () => void;
};

export function EditorMenu({ agentId, agentName, onOpenVersions, onRetire }: EditorMenuProps) {
  const router = useRouter();
  const actions = useEditorActions();
  const [isPending, startTransition] = useTransition();

  function duplicate(): void {
    startTransition(async () => {
      const result = await actions.duplicate(agentId);
      if (result.status !== "created") {
        toast.error(result.message);
        return;
      }
      toast.success(`Copied ${agentName}`, {
        description: "The copy has the saved settings and no number.",
        action: { label: "Open", onClick: () => router.push(`/agents/${result.agentId}`) },
      });
    });
  }

  return (
    <Menu
      label="More actions"
      align="end"
      trigger={
        <IconButton
          label="More actions"
          icon={<Icon icon={MoreVerticalIcon} size="md" />}
          size="md"
          variant="ghost"
          loading={isPending}
        />
      }
    >
      <MenuItem icon={<Icon icon={Clock01Icon} size="sm" />} onSelect={onOpenVersions}>
        Versions
      </MenuItem>
      <MenuItem icon={<Icon icon={Copy01Icon} size="sm" />} onSelect={duplicate}>
        Duplicate
      </MenuItem>
      <MenuSeparator />
      <MenuItem danger icon={<Icon icon={Delete02Icon} size="sm" />} onSelect={onRetire}>
        Retire agent
      </MenuItem>
    </Menu>
  );
}
