"use client";

import { useState, useTransition } from "react";
import type { McpTool } from "@voxai/core";
import { Badge, Button, Card, Dialog, Heading, Row, Stack, Status, Text, toast } from "@voxai/ui";
import {
  refreshMcpServer,
  removeMcpServer,
  signInToMcpServerAgain,
} from "../app/(dashboard)/tools/actions";

/**
 * One connected MCP server: where it is, the tools it offers, and whether the last
 * connection worked.
 *
 * Refreshing re-lists the tools, for a server that has gained or changed some since it
 * was added; calls use the list as of the last refresh. Removing asks first, because
 * agents using the server lose its tools on their next call.
 */

export type McpServerCardProps = {
  id: string;
  name: string;
  url: string;
  /** `oauth` for a server signed in to, which can be signed in to again. */
  authKind: "header" | "oauth";
  /** The secret's masked tail, or null for a server with none. */
  authDisplayHint: string | null;
  tools: readonly McpTool[];
  /** Already formatted, so server and browser render the same text. */
  refreshedLabel: string | null;
  lastErrorMessage: string | null;
  /** How many agents have this server turned on. */
  agentCount: number;
  canManage: boolean;
};

export function McpServerCard(props: McpServerCardProps) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [isRemoving, startRemove] = useTransition();
  const [isSigningIn, startSignIn] = useTransition();

  function handleSignIn(): void {
    startSignIn(async () => {
      const result = await signInToMcpServerAgain(props.id);
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      window.location.assign(result.url);
    });
  }

  function handleRefresh(): void {
    startRefresh(async () => {
      const result = await refreshMcpServer(props.id);
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      toast.success(result.toolCount === 1 ? "1 tool found" : `${result.toolCount} tools found`);
    });
  }

  function handleRemove(): void {
    startRemove(async () => {
      const result = await removeMcpServer(props.id);
      setIsConfirming(false);
      if (result.status === "error") {
        toast.error(result.message);
        return;
      }
      toast.success(`${props.name} removed`);
    });
  }

  return (
    <Card>
      <Stack gap="sm">
        <Row gap="md" align="center" justify="between">
          <Heading level={2} size="sm" className="min-w-0">
            {props.name}
          </Heading>
          {props.lastErrorMessage === null ? (
            <Status tone="success">Connected</Status>
          ) : (
            <Status tone="danger">Not working</Status>
          )}
        </Row>

        <Text size="sm" tone="muted" mono truncate>
          {props.url}
        </Text>

        <Text size="sm" tone="muted">
          {[
            props.tools.length === 1 ? "1 tool" : `${props.tools.length} tools`,
            props.agentCount === 0
              ? "not used by any agent yet"
              : props.agentCount === 1
                ? "used by 1 agent"
                : `used by ${props.agentCount} agents`,
            props.authKind === "oauth"
              ? "signed in with OAuth"
              : props.authDisplayHint === null
                ? "no secret"
                : `secret ${props.authDisplayHint}`,
            props.refreshedLabel === null ? null : `listed ${props.refreshedLabel}`,
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        </Text>

        {props.tools.length === 0 ? null : (
          <Row gap="xs" wrap>
            {props.tools.map((tool) => (
              <Badge key={tool.name} size="sm" tone="neutral">
                {tool.name}
              </Badge>
            ))}
          </Row>
        )}

        {props.lastErrorMessage === null ? null : (
          <Text size="sm" tone="danger">
            {props.lastErrorMessage}
          </Text>
        )}

        {props.canManage ? (
          <Row gap="sm">
            {props.authKind === "oauth" ? (
              <Button
                // The way back when a sign-in stops working, so it leads when one has.
                variant={props.lastErrorMessage === null ? "secondary" : "primary"}
                size="sm"
                loading={isSigningIn}
                onClick={handleSignIn}
              >
                Sign in again
              </Button>
            ) : null}
            <Button variant="secondary" size="sm" loading={isRefreshing} onClick={handleRefresh}>
              Refresh tools
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setIsConfirming(true)}>
              Remove
            </Button>
          </Row>
        ) : null}
      </Stack>

      <Dialog
        open={isConfirming}
        onOpenChange={setIsConfirming}
        title={`Remove ${props.name}?`}
        description="Its secret is deleted. Agents using it lose its tools on their next call."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsConfirming(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={isRemoving} onClick={handleRemove}>
              Remove
            </Button>
          </>
        }
      >
        <Text size="sm" tone="muted">
          {props.agentCount === 0
            ? "No agent uses it."
            : props.agentCount === 1
              ? "1 agent uses it."
              : `${props.agentCount} agents use it.`}
        </Text>
      </Dialog>
    </Card>
  );
}
