"use client";

import {
  Callout,
  CopyField,
  Disclosure,
  ExternalLink,
  Field,
  Input,
  PasswordInput,
  Stack,
  Text,
} from "@voxai/ui";
import type { McpConnect } from "./use-mcp-connect";

/**
 * The fields for connecting one MCP server, for whichever kind it is: a directory entry
 * that signs in, one that takes a key, one on the workspace's own subdomain, an app the
 * workspace registers with the server, or any other server by URL.
 *
 * Stateless. Everything it shows and edits is in the `connect` it is given, so the dialog
 * on an agent page and the Add tool page render the same form from the same state.
 */

export type McpConnectFieldsProps = {
  connect: McpConnect;
  /** The URL a server's sign-in returns to, for an app registered with the server. */
  redirectUri: string;
};

export function McpConnectFields({ connect, redirectUri }: McpConnectFieldsProps) {
  const { entry, fieldErrors } = connect;

  // Where to make the app, key or URL. An app the server did not list asks for a client
  // after the first attempt says so, with the general wording.
  const instructions = entry?.setup?.instructions;
  const guideText =
    instructions ??
    (connect.asksForClient
      ? "Register an app in the server's developer settings, add the redirect URL below to it, and copy its client ID and secret here."
      : undefined);

  return (
    <Stack gap="lg">
      {connect.error === null ? null : (
        <Callout tone={connect.needsClient ? "warning" : "danger"} title="Not connected" live>
          {connect.error}
        </Callout>
      )}
      {entry?.note === undefined ? null : (
        <Callout tone="info" title="Before you connect">
          {entry.note}
        </Callout>
      )}

      {guideText === undefined ? null : (
        <Text size="sm" tone="muted">
          {guideText}{" "}
          {entry?.setup === undefined ? null : (
            <ExternalLink href={entry.setup.docsUrl}>How to set it up</ExternalLink>
          )}
        </Text>
      )}

      <Field
        label="Name"
        hint="What an agent's Tools and apps section calls it."
        required
        error={fieldErrors["name"]}
      >
        {(control) => (
          <Input
            {...control}
            maxLength={60}
            placeholder="Acme CRM"
            value={connect.name}
            onChange={(event) => connect.setName(event.target.value)}
          />
        )}
      </Field>

      {connect.isCustom ? (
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
              value={connect.url}
              onChange={(event) => connect.setUrl(event.target.value)}
            />
          )}
        </Field>
      ) : null}

      {entry?.account === undefined ? null : (
        <Field
          label={entry.account.label}
          hint={entry.account.hint}
          required
          error={fieldErrors["url"]}
        >
          {(control) => (
            <Input
              {...control}
              autoComplete="off"
              placeholder={entry.account?.placeholder}
              value={connect.account}
              onChange={(event) => connect.setAccount(event.target.value)}
            />
          )}
        </Field>
      )}

      {entry?.pastedUrl === undefined ? null : (
        <Field
          label={entry.pastedUrl.label}
          hint={entry.pastedUrl.hint}
          required
          error={fieldErrors["url"]}
        >
          {(control) => (
            <PasswordInput
              {...control}
              autoComplete="off"
              value={connect.account}
              onChange={(event) => connect.setAccount(event.target.value)}
            />
          )}
        </Field>
      )}

      {entry?.key === undefined ? null : (
        <Field
          label={entry.key.label}
          hint="Stored encrypted."
          required
          error={fieldErrors["authValue"]}
        >
          {(control) => (
            <PasswordInput
              {...control}
              autoComplete="off"
              value={connect.key}
              onChange={(event) => connect.setKey(event.target.value)}
            />
          )}
        </Field>
      )}

      {connect.asksForClient ? (
        <Stack gap="lg">
          <CopyField label="Redirect URL" value={redirectUri} />
          <Field label="Client ID" required error={fieldErrors["clientId"]}>
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                value={connect.clientId}
                onChange={(event) => connect.setClientId(event.target.value)}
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
                value={connect.clientSecret}
                onChange={(event) => connect.setClientSecret(event.target.value)}
              />
            )}
          </Field>
        </Stack>
      ) : null}

      {connect.isCustom ? (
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
                  value={connect.authHeaderName}
                  onChange={(event) => connect.setAuthHeaderName(event.target.value)}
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
                  value={connect.authValue}
                  onChange={(event) => connect.setAuthValue(event.target.value)}
                />
              )}
            </Field>
          </Stack>
        </Disclosure>
      ) : null}
    </Stack>
  );
}
