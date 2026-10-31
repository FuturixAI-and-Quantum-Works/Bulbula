"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft01Icon, PlugSocketIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { mcpDirectory, mcpDirectoryCategories, type McpDirectoryEntry } from "@voxai/core";
import {
  ActionTile,
  Badge,
  Button,
  Dialog,
  Icon,
  Row,
  Stack,
  Text,
  TriggerButton,
  toast,
} from "@voxai/ui";
import { McpConnectFields } from "./McpConnectFields";
import { useMcpConnect, type McpConnectedApp } from "./use-mcp-connect";

/**
 * Connecting an MCP server from a dialog: a well-known one from the directory, or any
 * other by URL. Used where leaving the page would lose work, such as an agent being
 * edited; the Tools page has its own Add tool page for the same job.
 *
 * What it asks for, and how a refusal is worded, lives in `useMcpConnect` and
 * `McpConnectFields`, which the Add tool page shares.
 */

export type AddMcpServerDialogProps = {
  /** The URL a server's sign-in returns to, for an app registered with the server. */
  redirectUri: string;
  /**
   * Opens the sign-in in a pop-up and stays on this page, for an agent page whose
   * unsaved settings a redirect would lose.
   */
  popup?: boolean;
  /** Called with the app's name once it is connected, for the page to turn it on. */
  onConnected?: (name: string) => void;
  /**
   * A quieter trigger for use inside a form, or a tile for a page's row of ways to
   * add something.
   */
  triggerVariant?: "primary" | "secondary" | "tile";
};

/** Widened from the literal tuple, so optional fields read as optional. */
const directoryEntries: readonly McpDirectoryEntry[] = mcpDirectory;

export function AddMcpServerDialog({
  redirectUri,
  popup = false,
  onConnected,
  triggerVariant = "primary",
}: AddMcpServerDialogProps) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);

  function handleConnected(app: McpConnectedApp): void {
    if (app.toolCount === null) {
      toast.success(`${app.name} connected`);
    } else {
      toast.success(
        app.toolCount === 1 ? "Connected, with 1 tool" : `Connected, with ${app.toolCount} tools`,
        { description: "Turn it on for an agent in the agent's Tools tab." },
      );
    }
    setIsOpen(false);
    connect.reset();
    router.refresh();
    onConnected?.(app.name);
  }

  const connect = useMcpConnect({ popup, onConnected: handleConnected });
  const { step, entry } = connect;

  const footer =
    step.kind === "pick" ? (
      <Button variant="ghost" onClick={() => setIsOpen(false)}>
        Cancel
      </Button>
    ) : (
      <>
        <Button variant="ghost" startIcon={<Icon icon={ArrowLeft01Icon} />} onClick={connect.back}>
          Back
        </Button>
        <Button
          variant="primary"
          loading={connect.isBusy}
          disabled={!connect.canSubmit}
          onClick={connect.submit}
        >
          {connect.submitLabel}
        </Button>
      </>
    );

  return (
    <>
      {triggerVariant === "tile" ? (
        <ActionTile
          icon={<Icon icon={PlugSocketIcon} size="md" />}
          label="Connect an app"
          aria-haspopup="dialog"
          onClick={() => setIsOpen(true)}
        />
      ) : (
        <Button
          variant={triggerVariant}
          startIcon={<Icon icon={PlusSignIcon} />}
          onClick={() => setIsOpen(true)}
        >
          Connect an app
        </Button>
      )}

      <Dialog
        open={isOpen}
        onOpenChange={(next) => {
          setIsOpen(next);
          if (!next) connect.reset();
        }}
        title={entry === null ? "Add an MCP server" : `Connect ${entry.name}`}
        description={
          step.kind === "pick"
            ? "Pick a service to sign in to, or add any server by its URL. Agents you turn it on for can use its tools during a call."
            : "Bulbula connects now and lists the server's tools."
        }
        footer={footer}
      >
        {step.kind === "pick" ? (
          <Stack gap="lg">
            {mcpDirectoryCategories.map((category) => (
              <Stack key={category.id} gap="xs">
                <Text as="p" size="xs" weight="medium" tone="muted">
                  {category.label}
                </Text>
                <Row gap="xs" align="stretch" className="grid grid-cols-1 sm:grid-cols-2">
                  {directoryEntries
                    .filter((candidate) => candidate.category === category.id)
                    .map((candidate) => (
                      <TriggerButton
                        key={candidate.id}
                        label={`Connect ${candidate.name}`}
                        onClick={() => connect.choose(candidate)}
                      >
                        <Stack gap="xs" className="min-w-0">
                          <Row gap="sm" align="center">
                            <Text as="span" size="sm" weight="medium">
                              {candidate.name}
                            </Text>
                            {candidate.signIn === "oauth_app" ? (
                              <Badge size="sm" tone="neutral">
                                Needs an app
                              </Badge>
                            ) : candidate.signIn === "api_key" ? (
                              <Badge size="sm" tone="neutral">
                                API key
                              </Badge>
                            ) : null}
                          </Row>
                          <Text as="span" size="xs" tone="muted">
                            {candidate.description}
                          </Text>
                        </Stack>
                      </TriggerButton>
                    ))}
                </Row>
              </Stack>
            ))}
            <Row>
              <Button variant="secondary" size="sm" onClick={() => connect.choose(null)}>
                Another server, by URL
              </Button>
            </Row>
          </Stack>
        ) : (
          <McpConnectFields connect={connect} redirectUri={redirectUri} />
        )}
      </Dialog>
    </>
  );
}
