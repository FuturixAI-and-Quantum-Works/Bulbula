"use client";

import { useState } from "react";
import { Alert01Icon, Link04Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  ButtonLink,
  Callout,
  Divider,
  ExternalLink,
  Icon,
  Row,
  Stack,
  Status,
  Text,
} from "@voxai/ui";
import { ConnectionSetupGuide } from "./ConnectionSetupGuide";
import { ProviderCredentialForm } from "./ProviderCredentialForm";
import {
  removeCredential,
  testCredential,
  type TestConnectionResult,
} from "../app/(dashboard)/connections/actions";
import {
  connectionState,
  disconnectConsequence,
  joinNames,
  layerFor,
  usageSummary,
  type ConnectionItem,
} from "../lib/connections";
import { withProviderName } from "../lib/provider-message";

/**
 * One provider as a compact row: its name, its state, who depends on it, and the two
 * things you do to it.
 *
 * ## What this component is allowed to know
 *
 * The masked hint, whether a test has ever passed, and the last failure's message.
 * There is no prop through which a credential could arrive, which is the point:
 * `ConnectionItem` carries the same six metadata columns `listCredentials` returns and
 * nothing else.
 *
 * ## Where a test result lives
 *
 * On the row, under the name, until the next test replaces it. A toast is gone in five
 * seconds and the reason a provider is failing is something a user comes back to read;
 * the stored failure from the last session is shown the same way as a fresh one, so a
 * reload does not lose it.
 */

export type ConnectionRowProps = {
  item: ConnectionItem;
  /** Whether the signed-in user may change any of this. */
  canEdit: boolean;
  /** A line naming what this provider does, for the starter set. */
  capability?: string;
};

/** A verification date, in the reader's own locale. Rendered on the client so it is not the server's zone. */
function formatVerifiedAt(verifiedAt: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(verifiedAt);
}

export function ConnectionRow({ item, canEdit, capability }: ConnectionRowProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  /** The outcome of a test run on this page, which outranks what was stored before it. */
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const target = { kind: item.kind, provider: item.id } as const;
  const { signIn } = item;
  const hasNoFields = item.fields.length === 0 && signIn === null;
  const usage = usageSummary(item);
  const consequence = disconnectConsequence(item);

  /*
    A failed test run on this page is shown as failed even before the server's stored
    state catches up; otherwise the stored state decides.
  */
  const state =
    testResult?.status === "failed"
      ? ({ key: "failed", label: "Test failed", tone: "danger" } as const)
      : testResult?.status === "verified"
        ? ({ key: "verified", label: "Verified", tone: "success" } as const)
        : connectionState(item);

  const failureMessage =
    testResult?.status === "failed"
      ? testResult.message
      : testResult === null
        ? item.lastErrorMessage
        : null;

  async function handleTest(): Promise<void> {
    setIsTesting(true);
    setTestResult(null);
    const result = await testCredential(target);
    setIsTesting(false);
    setTestResult(result);
  }

  async function handleRemove(): Promise<void> {
    setIsRemoving(true);
    setRemoveError(null);
    const result = await removeCredential(target);
    setIsRemoving(false);

    if (result.status === "error") {
      setRemoveError(result.message);
      return;
    }
    setTestResult(null);
    setIsEditing(false);
  }

  const detail = capability ?? usage?.text;

  /*
    What an unconnected provider is good for, so a person choosing between them has
    something to go on: its capabilities, then what else the same key covers.
  */
  const description = item.isConnected
    ? null
    : [
        item.note === null ? null : `${item.note}.`,
        item.alsoCovers.length === 0
          ? null
          : `One key also covers ${joinNames(item.alsoCovers.map((kind) => layerFor(kind).jobTitle.toLowerCase()))}.`,
      ]
        .filter((part): part is string => part !== null)
        .join(" ");

  /*
    The detail line under a connected row: the masked key, then when it last worked or
    what to do about it, then what the provider can do. One line, so a column of rows
    reads as a column.
  */
  const statusPart =
    testResult !== null
      ? null
      : item.verifiedAt !== null
        ? `Last verified ${formatVerifiedAt(item.verifiedAt)}`
        : !item.isTestable
          ? item.untestableReason
          : item.lastErrorMessage === null
            ? "Test it to confirm the key works."
            : null;
  const detailParts = [statusPart, item.note].filter((part): part is string => part !== null);

  const disconnectControls = item.isConnected ? (
    <Stack gap="xs">
      <Row gap="sm" justify="between" align="center">
        <Text size="xs" tone="subtle">
          {signIn === null
            ? "Disconnecting deletes the stored key"
            : "Disconnecting deletes the stored sign-in"}
          {consequence === null ? "." : `, and ${consequence}.`}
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
      {removeError === null ? null : (
        <Text size="xs" tone="danger" role="alert">
          {removeError}
        </Text>
      )}
    </Stack>
  ) : null;

  return (
    <Stack gap="sm" className="px-4 py-3" data-connection={`${item.kind}:${item.id}`}>
      <Row gap="md" justify="between" align="center" wrap={false}>
        <Stack gap="xs" className="min-w-0 grow">
          <Row gap="md" align="center" className="min-w-0">
            <Text as="span" weight="medium" size="sm">
              {item.name}
            </Text>
            <Status tone={state.tone} size="sm">
              {state.label}
            </Status>
          </Row>

          {detail === undefined ? null : (
            <Text size="xs" tone={usage?.isWarning === true ? "warning" : "muted"}>
              {detail}
            </Text>
          )}
          {description === null || description === "" ? null : (
            <Text size="xs" tone="subtle">
              {description}
            </Text>
          )}
          {item.isConnected && (item.displayHint !== null || detailParts.length > 0) ? (
            <Text size="xs" tone="subtle">
              {item.displayHint === null ? null : (
                <Text as="span" size="xs" tone="subtle" mono>
                  {item.displayHint}
                </Text>
              )}
              {detailParts.length === 0
                ? null
                : `${item.displayHint === null ? "" : " · "}${detailParts.join(" · ")}`}
            </Text>
          ) : null}
        </Stack>

        {canEdit ? (
          <Row gap="sm" align="center" wrap={false} className="shrink-0">
            {item.isConnected && item.isTestable ? (
              <Button
                size="sm"
                variant="secondary"
                loading={isTesting}
                onClick={() => void handleTest()}
              >
                Test
              </Button>
            ) : null}

            {/* A sign-in provider not yet connected goes straight to the provider. */}
            {signIn?.kind === "available" && !item.isConnected ? (
              <ButtonLink href={signIn.href} size="sm" variant="secondary">
                {signIn.label}
              </ButtonLink>
            ) : null}

            {hasNoFields || (signIn !== null && !item.isConnected) ? null : (
              <Button
                size="sm"
                variant={item.isConnected ? "ghost" : "secondary"}
                onClick={() => setIsEditing((open) => !open)}
                aria-expanded={isEditing}
              >
                {isEditing ? "Close" : item.isConnected ? "Manage" : "Connect"}
              </Button>
            )}
          </Row>
        ) : null}
      </Row>

      {/* The result of the last test, inline. A failure carries the provider's own reason. */}
      {failureMessage !== null ? (
        <Callout
          tone="danger"
          title={`The ${item.name} test failed`}
          icon={<Icon icon={Alert01Icon} size="sm" />}
          live={testResult !== null}
          action={
            canEdit ? (
              <Button size="sm" variant="secondary" onClick={() => setIsEditing(true)}>
                Replace credentials
              </Button>
            ) : undefined
          }
        >
          {withProviderName(failureMessage, item.id, item.name)}
        </Callout>
      ) : null}

      {testResult?.status === "verified" ? (
        <Text size="xs" tone="success" role="status">
          {item.name} accepted the credentials just now.
        </Text>
      ) : null}

      {testResult?.status === "untestable" ? (
        <Text size="xs" tone="muted" role="status">
          {testResult.reason}
        </Text>
      ) : null}

      {hasNoFields ? (
        <Text size="xs" tone="subtle">
          This provider needs no credentials. It is available to every agent in the workspace.
        </Text>
      ) : null}

      {signIn?.kind === "unavailable" && !item.isConnected ? (
        <Text size="xs" tone="subtle">
          {signIn.reason}
        </Text>
      ) : null}

      {isEditing && canEdit && signIn !== null ? (
        <Stack gap="md" className="pt-1">
          <Divider subtle />
          <Row gap="sm" justify="between" align="center">
            <Text size="xs" tone="muted">
              {item.displayHint === null
                ? `Signed in to ${item.name}.`
                : `Signed in as ${item.displayHint}.`}{" "}
              Sign in again to switch accounts or to restore access that was removed.
            </Text>
            {signIn.kind === "available" ? (
              <ButtonLink href={signIn.href} size="sm" variant="secondary" className="shrink-0">
                Sign in again
              </ButtonLink>
            ) : null}
          </Row>
          {disconnectControls}
        </Stack>
      ) : null}

      {isEditing && canEdit && signIn === null ? (
        <Stack gap="md" className="pt-1">
          <Divider subtle />
          <ConnectionSetupGuide providerId={item.id} />
          <ProviderCredentialForm
            target={target}
            fields={item.fields}
            isConnected={item.isConnected}
            {...(item.docsUrl === null ? {} : { docsUrl: item.docsUrl })}
            onSaved={() => {
              setTestResult(null);
              setIsEditing(false);
            }}
            onCancel={() => setIsEditing(false)}
          />
          {item.docsUrl === null ? null : (
            <ExternalLink
              href={item.docsUrl}
              size="xs"
              startIcon={<Icon icon={Link04Icon} size="xs" />}
            >
              {item.isConnected ? `Open the ${item.name} console` : "Where to find these values"}
            </ExternalLink>
          )}
          {disconnectControls}
        </Stack>
      ) : null}
    </Stack>
  );
}
