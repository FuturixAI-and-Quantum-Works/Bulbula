"use client";

import { useState, useTransition } from "react";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import {
  Button,
  Callout,
  Dialog,
  Field,
  Icon,
  Input,
  PasswordInput,
  Stack,
  toast,
} from "@voxai/ui";
import { addMcpServer } from "../app/(dashboard)/tools/actions";
import type { FieldErrors } from "../lib/action-result";

/**
 * Connecting an MCP server.
 *
 * Adding connects at once and lists the server's tools, so a wrong URL or token is found
 * here, with the server's own reason, rather than on a call. The secret is optional:
 * many servers on a private network need none, and a header name with no secret sends
 * nothing.
 */

export function AddMcpServerDialog() {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [authHeaderName, setAuthHeaderName] = useState("Authorization");
  const [authValue, setAuthValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [isPending, startTransition] = useTransition();

  function reset(): void {
    setName("");
    setUrl("");
    setAuthHeaderName("Authorization");
    setAuthValue("");
    setError(null);
    setFieldErrors({});
  }

  function handleAdd(): void {
    setError(null);
    setFieldErrors({});
    startTransition(async () => {
      const result = await addMcpServer({ name, url, authHeaderName, authValue });
      if (result.status === "invalid") {
        setFieldErrors(result.fieldErrors);
        setError(result.message);
        return;
      }
      if (result.status === "error") {
        setError(result.message);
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
        title="Add an MCP server"
        description="VoxAI connects now and lists the server's tools. Agents you turn it on for can call them during a call."
        footer={
          <>
            <Button variant="ghost" onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={isPending}
              disabled={name.trim() === "" || url.trim() === ""}
              onClick={handleAdd}
            >
              Connect
            </Button>
          </>
        }
      >
        <Stack gap="lg">
          {error === null ? null : (
            <Callout tone="danger" title="Not added" live>
              {error}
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

          <Field
            label="Auth header"
            hint="The header the secret is sent in. Leave the secret empty if the server needs none."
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
            hint="Sent exactly as typed, so a bearer token is entered as “Bearer …”. Stored encrypted."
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
      </Dialog>
    </>
  );
}
