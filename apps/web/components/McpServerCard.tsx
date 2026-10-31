"use client";

import { Fragment, useState, useTransition } from "react";
import Link from "next/link";
import { AlertCircleIcon, CheckmarkCircle02Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import type { McpTool } from "@voxai/core";
import {
  Badge,
  Button,
  Callout,
  Card,
  Dialog,
  FactList,
  Heading,
  Icon,
  IconTile,
  Row,
  Stack,
  Text,
  TextLink,
  toast,
} from "@voxai/ui";
import {
  refreshMcpServer,
  removeMcpServer,
  signInToMcpServerAgain,
} from "../app/(dashboard)/tools/actions";
import type { UsedBy } from "./ToolsTable";

/**
 * One connected MCP server, in the card beside the table: where it is, whether the last
 * connection worked, who uses it, and the tools it offers.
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
  /** What an agent can do with it, when the directory knows the app. */
  summary: string | null;
  /** The agents that have this server turned on. */
  usedBy: readonly UsedBy[];
  canManage: boolean;
};

/** "A", "A and B", "A, B and C": agent names as links, since each is a page to go to. */
function AgentLinks({ agents }: { agents: readonly UsedBy[] }) {
  if (agents.length === 0) return "No agent yet";
  return agents.map((agent, index) => (
    <Fragment key={agent.id}>
      {index === 0 ? "" : index === agents.length - 1 ? " and " : ", "}
      <TextLink as={Link} href={`/agents/${agent.id}`} tone="accent">
        {agent.name}
      </TextLink>
    </Fragment>
  ));
}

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

  const agentCount = props.usedBy.length;
  const hasError = props.lastErrorMessage !== null;

  return (
    <Card as="aside" aria-label={props.name}>
      <Stack gap="lg">
        <Row gap="md" align="center" wrap={false}>
          <IconTile>{props.name.charAt(0).toLocaleUpperCase()}</IconTile>
          <Stack gap="none" className="min-w-0 grow">
            <Heading level={2} size="sm">
              {props.name}
            </Heading>
            <Text size="xs" tone="subtle" mono truncate>
              {props.url}
            </Text>
          </Stack>
          {hasError ? (
            <Badge tone="danger" size="sm" startIcon={<Icon icon={AlertCircleIcon} size="sm" />}>
              Not working
            </Badge>
          ) : (
            <Badge
              tone="success"
              size="sm"
              startIcon={<Icon icon={CheckmarkCircle02Icon} size="sm" />}
            >
              Connected
            </Badge>
          )}
        </Row>

        {props.lastErrorMessage === null ? null : (
          <Callout
            tone="danger"
            live
            title="The last connection failed"
            icon={<Icon icon={AlertCircleIcon} size="sm" />}
          >
            {props.lastErrorMessage}
          </Callout>
        )}

        <FactList
          items={[
            ...(props.summary === null ? [] : [{ term: "Lets an agent", value: props.summary }]),
            { term: "Used by", value: <AgentLinks agents={props.usedBy} /> },
            {
              term: "Sign-in",
              value:
                props.authKind === "oauth"
                  ? "OAuth"
                  : props.authDisplayHint === null
                    ? "No secret"
                    : `Secret ${props.authDisplayHint}`,
            },
            { term: "Tools listed", value: props.refreshedLabel ?? "Not yet" },
          ]}
        />

        {props.tools.length === 0 ? null : (
          <Stack gap="sm">
            <Text eyebrow size="xs" tone="subtle">
              {props.tools.length === 1 ? "1 tool" : `${props.tools.length} tools`}
            </Text>
            <Row gap="xs" wrap>
              {props.tools.map((tool) => (
                <Badge key={tool.name} size="sm" tone="neutral" mono>
                  {tool.name}
                </Badge>
              ))}
            </Row>
          </Stack>
        )}

        {props.canManage ? (
          <Stack gap="sm">
            <Row gap="sm">
              {props.authKind === "oauth" ? (
                <Button
                  // The way back when a sign-in stops working, so it leads when one has.
                  variant={hasError ? "primary" : "secondary"}
                  size="md"
                  loading={isSigningIn}
                  onClick={handleSignIn}
                >
                  Sign in again
                </Button>
              ) : null}
              <Button
                variant="secondary"
                loading={isRefreshing}
                startIcon={<Icon icon={RefreshIcon} />}
                onClick={handleRefresh}
              >
                Refresh tools
              </Button>
              <Button variant="ghost" onClick={() => setIsConfirming(true)}>
                Remove
              </Button>
            </Row>
            <Text size="xs" tone="subtle">
              Removing {props.name} deletes its secret.{" "}
              {agentCount === 0
                ? "No agent uses it."
                : agentCount === 1
                  ? "The agent using it loses its tools on its next call."
                  : `The ${agentCount} agents using it lose its tools on their next call.`}
            </Text>
          </Stack>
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
          {agentCount === 0
            ? "No agent uses it."
            : agentCount === 1
              ? "1 agent uses it."
              : `${agentCount} agents use it.`}
        </Text>
      </Dialog>
    </Card>
  );
}
