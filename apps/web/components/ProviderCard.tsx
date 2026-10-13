"use client";

import { useState } from "react";
import {
  Alert01Icon,
  CheckmarkCircle02Icon,
  Link04Icon,
  PlugSocketIcon,
} from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Card,
  Divider,
  ExternalLink,
  Heading,
  HelpText,
  Icon,
  Row,
  Stack,
  Text,
  toast,
} from "@voxai/ui";
import type { CredentialField } from "@voxai/core";
import { ProviderCredentialForm } from "./ProviderCredentialForm";
import {
  removeCredential,
  testCredential,
  type ProviderTarget,
} from "../app/(dashboard)/settings/providers/actions";

/**
 * One provider, its connection status, and the controls that change it.
 *
 * ## What this component is allowed to know
 *
 * The masked hint, whether a test has ever passed, and the last failure's message.
 * That is the whole of it — there is no prop through which a credential could arrive,
 * which is the point. `CredentialSummary` in `@voxai/db` is the type that guarantees
 * it, and this card takes those fields individually rather than the row, so nothing
 * can be widened into it later.
 *
 * ## Why the status is three states rather than a boolean
 *
 * "Connected" and "verified" are different claims, and conflating them is how a user
 * ends up debugging a call that fails on a key the UI called good. A stored credential
 * that nobody has tested says exactly that; a tested one carries the date; a failed one
 * carries the provider's own reason. `putCredential` clears `verifiedAt` on every
 * write for the same reason, so an updated key never inherits the old one's tick.
 */

export type ProviderCardProps = {
  target: ProviderTarget;
  /** Display name from the registry, for example "Deepgram Aura". */
  name: string;
  /** The provider's declared credential fields. */
  fields: readonly CredentialField[];
  /** Where a user gets their key. */
  docsUrl?: string;
  /** Masked tail of the stored secret, such as `••••a91f`. Null when never stored. */
  displayHint: string | null;
  /** When a test last passed. Null when never tested, or when the last test failed. */
  verifiedAt: Date | null;
  /** Why the last test failed. A provider's message, never a credential. */
  lastErrorMessage: string | null;
  /** Whether a credential row exists for this provider. */
  isConnected: boolean;
  /** Whether VoxAI has a probe for this provider at all. */
  isTestable: boolean;
  /** Why it cannot be tested, when it cannot. */
  untestableReason?: string;
  /** Whether the signed-in user may change any of this. */
  canEdit: boolean;
  /** Short sentence naming what this provider does in a call. */
  capability?: string;
};

/**
 * The status badge's content.
 *
 * Returned as data rather than markup so the three states are visible in one place
 * and cannot drift into three separate conditional branches in the JSX. Each pairs a
 * tone with an icon and a word, so the state survives without color vision — the
 * requirement in AGENTS.md §8 that color is never the only channel.
 */
function statusBadge(params: {
  readonly isConnected: boolean;
  readonly verifiedAt: Date | null;
  readonly hasError: boolean;
}) {
  if (!params.isConnected) {
    return { tone: "neutral", icon: PlugSocketIcon, label: "Not connected" } as const;
  }
  if (params.hasError) {
    return { tone: "danger", icon: Alert01Icon, label: "Test failed" } as const;
  }
  if (params.verifiedAt !== null) {
    return { tone: "success", icon: CheckmarkCircle02Icon, label: "Verified" } as const;
  }
  return { tone: "warning", icon: Alert01Icon, label: "Untested" } as const;
}

/**
 * A verification date, in the reader's own locale.
 *
 * Rendered on the client deliberately. A date formatted on the server carries the
 * server's timezone, so a key verified at 16:58 local would read as 15:58 to the
 * person who just pressed the button — which reads as the page being wrong rather
 * than as a timezone. The workspace timezone governs scheduling, not this.
 */
function formatVerifiedAt(verifiedAt: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(verifiedAt);
}

export function ProviderCard({
  target,
  name,
  fields,
  docsUrl,
  displayHint,
  verifiedAt,
  lastErrorMessage,
  isConnected,
  isTestable,
  untestableReason,
  canEdit,
  capability,
}: ProviderCardProps) {
  /*
    The form is collapsed by default for a connected provider and open for a
    disconnected one, which matches what each is for: a connected provider is
    something you check, and a disconnected one is something you fill in. A wall of
    thirty open forms would also bury the two providers that need attention.
  */
  const [isEditing, setIsEditing] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);

  const hasNoFields = fields.length === 0;
  const status = statusBadge({ isConnected, verifiedAt, hasError: lastErrorMessage !== null });

  async function handleTest(): Promise<void> {
    setIsTesting(true);
    const result = await testCredential(target);
    setIsTesting(false);

    if (result.status === "verified") {
      toast.success(`${name} is working`);
      return;
    }
    if (result.status === "untestable") {
      // `info`, not `error`. Nothing failed; we simply cannot check this one.
      toast.info(`${name} cannot be tested`, { description: result.reason });
      return;
    }
    toast.error(`${name} rejected the credentials`, { description: result.message });
  }

  async function handleRemove(): Promise<void> {
    setIsRemoving(true);
    const result = await removeCredential(target);
    setIsRemoving(false);

    if (result.status === "error") {
      toast.error(`Could not disconnect ${name}`, { description: result.message });
      return;
    }
    toast.success(`${name} disconnected`);
    setIsEditing(false);
  }

  return (
    // `article` rather than `li`: the card is a self-contained unit inside a labelled
    // section, and the grid that holds it is not a list. See the note at its call site.
    <Card as="article" elevation="flat" className="min-w-0">
      <Stack gap="md">
        <Row gap="md" justify="between" align="start">
          <Stack gap="xs" className="min-w-0">
            <Row gap="sm" align="center" className="min-w-0">
              <Heading level={3} size="sm" className="min-w-0">
                {name}
              </Heading>
              <Badge
                tone={status.tone}
                size="sm"
                startIcon={<Icon icon={status.icon} size="xs" />}
              >
                {status.label}
              </Badge>
            </Row>

            {capability === undefined ? null : (
              <Text size="xs" tone="subtle">
                {capability}
              </Text>
            )}

            {/*
              The masked hint, which is the only part of a stored secret that exists
              outside the database. Enough to tell two keys apart, and deliberately not
              enough to be worth stealing — `credentialHint` keeps four characters and
              masks anything shorter than nine entirely.
            */}
            {isConnected && displayHint !== null ? (
              <Text size="xs" tone="muted" mono>
                {displayHint}
              </Text>
            ) : null}

            {isConnected && verifiedAt !== null ? (
              <Text size="xs" tone="success">
                Last verified {formatVerifiedAt(verifiedAt)}
              </Text>
            ) : null}
          </Stack>

          {canEdit ? (
            <Row gap="sm" align="center" className="shrink-0 ms-auto">
              {isConnected && isTestable ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={isTesting}
                  onClick={() => void handleTest()}
                >
                  Test
                </Button>
              ) : null}

              {hasNoFields ? null : (
                <Button
                  size="sm"
                  variant={isConnected ? "ghost" : "primary"}
                  onClick={() => setIsEditing((open) => !open)}
                  // The control's own state, so a screen reader knows the form below
                  // belongs to it and whether it is showing.
                  aria-expanded={isEditing}
                >
                  {isEditing ? "Close" : isConnected ? "Replace key" : "Connect"}
                </Button>
              )}
            </Row>
          ) : null}
        </Row>

        {/*
          The last failure, kept on the card rather than only in a toast. A toast is
          gone in five seconds and the reason a provider is failing is something a user
          comes back to this page to read.
        */}
        {lastErrorMessage !== null ? (
          <HelpText tone="error">{lastErrorMessage}</HelpText>
        ) : null}

        {isConnected && !isTestable && untestableReason !== undefined ? (
          <HelpText>{untestableReason}</HelpText>
        ) : null}

        {hasNoFields ? (
          <HelpText>
            This provider needs no credentials. It is available to every agent in the
            workspace.
          </HelpText>
        ) : null}

        {isEditing && canEdit ? (
          <Stack gap="md">
            <Divider subtle />
            <ProviderCredentialForm
              target={target}
              fields={fields}
              isConnected={isConnected}
              {...(docsUrl === undefined ? {} : { docsUrl })}
              onSaved={() => setIsEditing(false)}
              onCancel={() => setIsEditing(false)}
            />
            {isConnected ? (
              <Row gap="sm" justify="between" align="center">
                <Text size="xs" tone="subtle">
                  Disconnecting deletes the stored key. Agents using this provider will
                  stop working until it is reconnected.
                </Text>
                <Button
                  size="sm"
                  variant="danger"
                  loading={isRemoving}
                  onClick={() => void handleRemove()}
                  className="shrink-0"
                >
                  Disconnect
                </Button>
              </Row>
            ) : null}
          </Stack>
        ) : null}

        {/*
          Only while disconnected. Once a key is stored, "where to find this key" is
          answering a question the user has already answered.
        */}
        {docsUrl === undefined || isConnected ? null : (
          <ExternalLink href={docsUrl} size="xs" startIcon={<Icon icon={Link04Icon} size="xs" />}>
            Where to find this key
          </ExternalLink>
        )}
      </Stack>
    </Card>
  );
}
