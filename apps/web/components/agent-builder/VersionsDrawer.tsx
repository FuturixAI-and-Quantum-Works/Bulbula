"use client";

import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  SheetBody,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
} from "@voxai/ui";
import type { AgentVersionSummary } from "../../lib/agent-queries";
import { formatSavedAt, useIsClient } from "./use-is-client";

/**
 * Every version the agent has been saved as, with a way back to any of them.
 *
 * Restoring saves the old settings again as the newest version, so nothing is lost and the
 * list only grows. It is off while the draft has unsaved edits, because a restore replaces
 * the draft and would drop them without asking.
 */

export type VersionsDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  versions: readonly AgentVersionSummary[];
  liveVersion: number | null;
  /** Unsaved edits exist, so a restore would discard them. */
  isDirty: boolean;
  /** Which row's Restore was pressed, so only that one shows a spinner. */
  restoringVersion: number | null;
  isRestoring: boolean;
  onRestore: (version: number) => void;
};

export function VersionsDrawer({
  open,
  onOpenChange,
  versions,
  liveVersion,
  isDirty,
  restoringVersion,
  isRestoring,
  onRestore,
}: VersionsDrawerProps) {
  const isClient = useIsClient();

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="end"
      width="wide"
      title="Versions"
      description="Every save is kept. Restoring earlier settings saves them again as the current ones."
    >
      <SheetBody>
        {versions.length === 0 ? (
          <EmptyState
            compact
            title="Nothing saved yet"
            description="Each time you save, the settings are kept here so you can go back to them."
          />
        ) : (
          <Card padding="sm">
            <Stack gap="sm">
              <Table caption="Version history">
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Version</TableHeaderCell>
                    <TableHeaderCell>Saved</TableHeaderCell>
                    <TableHeaderCell>Note</TableHeaderCell>
                    <TableHeaderCell align="end">Action</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {versions.map((version) => (
                    <TableRow key={version.version}>
                      <TableCell nowrap>
                        <Text as="span" size="data" mono>
                          v{version.version}
                        </Text>
                      </TableCell>
                      <TableCell nowrap>
                        <Text as="span" size="data" mono>
                          {isClient ? formatSavedAt(version.createdAt) : ""}
                        </Text>
                      </TableCell>
                      <TableCell>
                        <Text
                          as="span"
                          size="sm"
                          tone={version.changeNote === null ? "subtle" : "default"}
                        >
                          {version.changeNote ?? "No note"}
                        </Text>
                      </TableCell>
                      <TableCell align="end" nowrap>
                        {version.version === liveVersion ? (
                          <Badge size="sm" tone="success">
                            Current
                          </Badge>
                        ) : (
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={`Restore version ${version.version}`}
                            disabled={isDirty || isRestoring}
                            loading={isRestoring && restoringVersion === version.version}
                            onClick={() => onRestore(version.version)}
                          >
                            Restore
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {isDirty ? (
                <Text size="xs" tone="subtle">
                  Restore is off while you have unsaved changes, because it would replace them.
                </Text>
              ) : null}
            </Stack>
          </Card>
        )}
      </SheetBody>
    </Drawer>
  );
}
