"use client";

import { createContext, use } from "react";
import Link from "next/link";
import { findProvider, type ProviderKind } from "@voxai/core";
import { Row, Status, TextLink } from "@voxai/ui";

/**
 * Whether the chosen provider has a credential in this workspace, shown beside the
 * select that chose it.
 *
 * The builder offers every runnable provider whether or not a key is connected, so
 * without this the first sign of a missing key is a call that fails. The set of
 * connected providers is read once on the server and shared through context, because
 * the transcriber, model, voice and carrier selects all need it and threading one
 * prop through four sections is how one of them ends up not showing it.
 *
 * The link goes to the page that connects a provider rather than doing it inline: a
 * key is a secret that is typed into one place, once, and never shown again, and a
 * second place that accepts one is a second place to get that wrong.
 */

/** Where a provider is connected. */
export const CONNECT_PROVIDER_HREF = "/settings/providers";

const ProviderConnectionsContext = createContext<ReadonlySet<string>>(new Set());

export const ProviderConnectionsProvider = ProviderConnectionsContext.Provider;

/** The ids of the providers this workspace has connected. */
export function useConnectedProviders(): ReadonlySet<string> {
  return use(ProviderConnectionsContext);
}

export type ProviderConnectionNoteProps = {
  kind: ProviderKind;
  /** The provider's registry id. */
  provider: string;
};

export function ProviderConnectionNote({ kind, provider }: ProviderConnectionNoteProps) {
  const connected = useConnectedProviders();

  // A provider that takes no credentials, such as the browser "carrier", has nothing to
  // connect, and "Not connected" beside it would be a false alarm.
  const entry = findProvider(kind, provider);
  if (entry !== undefined && entry.credentials.length === 0) {
    return null;
  }

  if (connected.has(provider)) {
    return (
      <Status tone="success" size="sm">
        Connected
      </Status>
    );
  }

  return (
    <Row gap="sm" align="center">
      <Status tone="warning" size="sm">
        Not connected
      </Status>
      <TextLink as={Link} href={CONNECT_PROVIDER_HREF} tone="accent" variant="inline">
        Connect
      </TextLink>
    </Row>
  );
}
