"use client";

import { useState, useTransition } from "react";
import { ArrowLeft01Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { mcpDirectory, type McpDirectoryEntry } from "@voxai/core";
import {
  Badge,
  Button,
  Callout,
  CopyField,
  Dialog,
  Disclosure,
  ExternalLink,
  Field,
  Icon,
  Input,
  PasswordInput,
  Row,
  Stack,
  Text,
  TriggerButton,
  toast,
} from "@voxai/ui";
import { addMcpServer } from "../app/(dashboard)/tools/actions";
import type { FieldErrors } from "../lib/action-result";

/**
 * Connecting an MCP server: a well-known one from the directory, or any other by URL.
 *
 * Connecting finds out how the server signs in. One that uses OAuth sends the person to
 * its sign-in page and back to the Tools page, where the server appears; one that needs
 * no sign-in, or is given a secret header, is connected and listed at once. Either way a
 * wrong URL or a refused sign-in is found here, with the server's own reason, rather than
 * on a call.
 *
 * Some servers (HubSpot, Asana) accept only apps registered with them, so the form asks
 * for that app's client ID and secret, with the redirect URL the app must allow. A server
 * not in the directory that turns out to need one gets the same fields after the first
 * attempt says so.
 */

export type AddMcpServerDialogProps = {
  /** The URL a server's sign-in returns to, for an app registered with the server. */
  redirectUri: string;
};

type Step =
  | { readonly kind: "pick" }
  | { readonly kind: "details"; readonly entry: McpDirectoryEntry | null };

export function AddMcpServerDialog({ redirectUri }: AddMcpServerDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [authHeaderName, setAuthHeaderName] = useState("Authorization");
  const [authValue, setAuthValue] = useState("");
  const [needsClient, setNeedsClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [isPending, startTransition] = useTransition();

  function reset(): void {
    setStep({ kind: "pick" });
    setName("");
    setUrl("");
    setClientId("");
    setClientSecret("");
    setAuthHeaderName("Authorization");
    setAuthValue("");
    setNeedsClient(false);
    setError(null);
    setFieldErrors({});
  }

  function choose(entry: McpDirectoryEntry | null): void {
    setStep({ kind: "details", entry });
    setName(entry?.name ?? "");
    setUrl(entry?.url ?? "");
    setNeedsClient(false);
    setError(null);
    setFieldErrors({});
  }

  function handleConnect(): void {
    setError(null);
    setFieldErrors({});
    startTransition(async () => {
      const result = await addMcpServer({
        name,
        url,
        authHeaderName,
        authValue,
        clientId,
        clientSecret,
      });
      if (result.status === "invalid") {
        setFieldErrors(result.fieldErrors);
        setError(result.message);
        return;
      }
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      if (result.status === "needs_client") {
        setNeedsClient(true);
        setError(result.message);
        return;
      }
      if (result.status === "redirect") {
        // Leaves the app for the server's sign-in page, which sends the person back.
        window.location.assign(result.url);
        return;
      }
      toast.success(
        result.toolCount === 1
          ? "Connected, with 1 tool"
          : `Connected, with ${result.toolCount} tools`,
        { description: "Turn it on for an agent in the agent's Tools tab." },
      );
      setIsOpen(false);
      reset();
    });
  }

  const entry = step.kind === "details" ? step.entry : null;
  const asksForClient = entry?.signIn === "oauth_app" || needsClient;
  const isCustom = step.kind === "details" && entry === null;

  const footer =
    step.kind === "pick" ? (
      <Button variant="ghost" onClick={() => setIsOpen(false)}>
        Cancel
      </Button>
    ) : (
      <>
        <Button
          variant="ghost"
          startIcon={<Icon icon={ArrowLeft01Icon} />}
          onClick={() => {
            setStep({ kind: "pick" });
            setNeedsClient(false);
            setError(null);
            setFieldErrors({});
          }}
        >
          Back
        </Button>
        <Button
          variant="primary"
          loading={isPending}
          disabled={
            name.trim() === "" ||
            url.trim() === "" ||
            (asksForClient && (clientId.trim() === "" || clientSecret.trim() === ""))
          }
          onClick={handleConnect}
        >
          {entry === null ? "Connect" : `Sign in to ${entry.name}`}
        </Button>
      </>
    );

  return (
    <>
      <Button
        variant="primary"
        startIcon={<Icon icon={PlusSignIcon} />}
        onClick={() => setIsOpen(true)}
      >
        Add MCP server
      </Button>

      <Dialog
        open={isOpen}
        onOpenChange={(next) => {
          setIsOpen(next);
          if (!next) reset();
        }}
        title={entry === null ? "Add an MCP server" : `Connect ${entry.name}`}
        description={
          step.kind === "pick"
            ? "Pick a service to sign in to, or add any server by its URL. Agents you turn it on for can use its tools during a call."
            : "VoxAI connects now and lists the server's tools."
        }
        footer={footer}
      >
        {step.kind === "pick" ? (
          <Stack gap="md">
            <Row gap="xs" align="stretch" className="grid grid-cols-1 sm:grid-cols-2">
              {mcpDirectory.map((candidate) => (
                <TriggerButton
                  key={candidate.id}
                  label={`Connect ${candidate.name}`}
                  onClick={() => choose(candidate)}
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
                      ) : null}
                    </Row>
                    <Text as="span" size="xs" tone="muted">
                      {candidate.description}
                    </Text>
                  </Stack>
                </TriggerButton>
              ))}
            </Row>
            <Row>
              <Button variant="secondary" size="sm" onClick={() => choose(null)}>
                Another server, by URL
              </Button>
            </Row>
          </Stack>
        ) : (
          <Stack gap="lg">
            {error === null ? null : (
              <Callout tone={needsClient ? "warning" : "danger"} title="Not connected" live>
                {error}
              </Callout>
            )}
            {entry?.note === undefined ? null : (
              <Callout tone="info" title="Before you connect">
                {entry.note}
              </Callout>
            )}

            <Field
              label="Name"
              hint="What agents' Tools tabs call it."
              required
              error={fieldErrors["name"]}
            >
              {(control) => (
                <Input
                  {...control}
                  maxLength={60}
                  placeholder="Acme CRM"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>

            {isCustom ? (
              <Field
                label="Server URL"
                hint="Its Streamable HTTP endpoint, often ending in /mcp."
                required
                error={fieldErrors["url"]}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="url"
                    inputMode="url"
                    placeholder="https://mcp.example.com/mcp"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                )}
              </Field>
            ) : null}

            {asksForClient ? (
              <Stack gap="md">
                <Text size="sm" tone="muted">
                  {entry?.setup?.instructions ??
                    "Register an app in the server's developer settings, add the redirect URL below to it, and copy its client ID and secret here."}{" "}
                  {entry?.setup === undefined ? null : (
                    <ExternalLink href={entry.setup.docsUrl}>How to set it up</ExternalLink>
                  )}
                </Text>
                <CopyField label="Redirect URL" value={redirectUri} />
                <Field label="Client ID" required error={fieldErrors["clientId"]}>
                  {(control) => (
                    <Input
                      {...control}
                      autoComplete="off"
                      value={clientId}
                      onChange={(event) => setClientId(event.target.value)}
                    />
                  )}
                </Field>
                <Field
                  label="Client secret"
                  hint="Stored encrypted. Used only to sign in and to renew the sign-in."
                  required
                  error={fieldErrors["clientSecret"]}
                >
                  {(control) => (
                    <PasswordInput
                      {...control}
                      autoComplete="off"
                      value={clientSecret}
                      onChange={(event) => setClientSecret(event.target.value)}
                    />
                  )}
                </Field>
              </Stack>
            ) : null}

            {isCustom ? (
              <Disclosure label="Use an API key instead of signing in">
                <Stack gap="md">
                  <Field
                    label="Auth header"
                    hint="The header the key is sent in."
                    error={fieldErrors["authHeaderName"]}
                  >
                    {(control) => (
                      <Input
                        {...control}
                        maxLength={100}
                        value={authHeaderName}
                        onChange={(event) => setAuthHeaderName(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field
                    label="Secret"
                    hint="Sent exactly as typed, so a bearer token is entered as “Bearer …”. Stored encrypted. Leave it empty to sign in instead, if the server asks."
                    error={fieldErrors["authValue"]}
                  >
                    {(control) => (
                      <PasswordInput
                        {...control}
                        autoComplete="off"
                        placeholder="Bearer sk-…"
                        value={authValue}
                        onChange={(event) => setAuthValue(event.target.value)}
                      />
                    )}
                  </Field>
                </Stack>
              </Disclosure>
            ) : null}
          </Stack>
        )}
      </Dialog>
    </>
  );
}
