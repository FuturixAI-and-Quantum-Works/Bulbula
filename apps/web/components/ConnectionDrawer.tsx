"use client";

import { useEffect, useState } from "react";
import { Alert01Icon, Link04Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  ButtonLink,
  Callout,
  Divider,
  Drawer,
  ExternalLink,
  Icon,
  Row,
  SheetBody,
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
  jobsPhrase,
  usageSummary,
  type ProviderEntry,
} from "../lib/connections";
import { withProviderName } from "../lib/provider-message";

/**
 * Everything about one provider, in a panel from the trailing edge: its key, whether the
 * key works, who depends on it, and the way to remove it.
 *
 * This is what used to open inline under a row and push the rest of the list down the
 * page. In a drawer the list stays where it was, the form gets the width it needs, and
 * closing it puts focus back on the row's button, so the list is still the page and the
 * provider is one thing you visit.
 *
 * ## What this component is allowed to know
 *
 * The same metadata a row did: the masked hint, whether a test passed, the last failure's
 * message. A credential cannot arrive through any prop.
 */

export type ConnectionDrawerProps = {
  /** The provider to show, or null while the drawer is closed. */
  entry: ProviderEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
};

/** A verification date, in the reader's own locale. */
function formatVerifiedAt(verifiedAt: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(verifiedAt);
}

export function ConnectionDrawer({ entry, open, onOpenChange, canEdit }: ConnectionDrawerProps) {
  const [isTesting, setIsTesting] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // A result belongs to the provider it was run on; opening another starts clean.
  const entryId = entry?.id ?? null;
  useEffect(() => {
    setTestResult(null);
    setRemoveError(null);
  }, [entryId]);

  if (entry === null) {
    return null;
  }

  const item = entry.primary;
  const target = { kind: item.kind, provider: item.id } as const;
  const { signIn } = item;
  const hasNoFields = item.fields.length === 0 && signIn === null;
  const consequence = disconnectConsequence(item);
  const usage = usageSummary({ ...item, agentNames: entry.agentNames });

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

  const statusDetail =
    item.verifiedAt !== null
      ? `Last verified ${formatVerifiedAt(item.verifiedAt)}`
      : !item.isTestable
        ? item.untestableReason
        : item.lastErrorMessage === null
          ? "Test it to confirm the key works."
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
    onOpenChange(false);
  }

  const covers =
    entry.kinds.length > 1
      ? `One key covers ${jobsPhrase(entry.kinds).toLowerCase()}.`
      : `${jobsPhrase(entry.kinds)}.`;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      side="end"
      width="wide"
      title={entry.isConnected ? entry.name : `Connect ${entry.name}`}
      description={item.note === null ? covers : `${covers} ${item.note}.`}
    >
      <SheetBody className="gap-6">
        {entry.isConnected ? (
          <Stack gap="sm">
            <Row gap="md" justify="between" align="center" wrap={false}>
              <Stack gap="xs" className="min-w-0">
                <Row gap="md" align="center">
                  <Status tone={state.tone} size="sm">
                    {state.label}
                  </Status>
                  {item.displayHint === null ? null : (
                    <Text as="span" size="xs" tone="subtle" mono>
                      {item.displayHint}
                    </Text>
                  )}
                </Row>
                {testResult === null && statusDetail !== null ? (
                  <Text size="xs" tone="subtle">
                    {statusDetail}
                  </Text>
                ) : null}
              </Stack>
              {canEdit && item.isTestable ? (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={isTesting}
                  onClick={() => void handleTest()}
                  className="shrink-0"
                >
                  Test key
                </Button>
              ) : null}
            </Row>
            {usage === null ? null : (
              <Text size="xs" tone={usage.isWarning ? "warning" : "muted"}>
                {usage.text}
              </Text>
            )}
            {testResult?.status === "verified" ? (
              <Text size="xs" tone="success" role="status">
                {entry.name} accepted the credentials just now.
              </Text>
            ) : null}
            {testResult?.status === "untestable" ? (
              <Text size="xs" tone="muted" role="status">
                {testResult.reason}
              </Text>
            ) : null}
          </Stack>
        ) : usage === null ? null : (
          <Text size="xs" tone={usage.isWarning ? "warning" : "muted"}>
            {usage.text}
          </Text>
        )}

        {failureMessage === null ? null : (
          <Callout
            tone="danger"
            title={`The ${entry.name} test failed`}
            icon={<Icon icon={Alert01Icon} size="sm" />}
            live={testResult !== null}
          >
            {withProviderName(failureMessage, item.id, entry.name)}
          </Callout>
        )}

        {hasNoFields ? (
          <Text size="sm" tone="muted">
            This provider needs no credentials. It is available to every agent in the workspace.
          </Text>
        ) : null}

        {signIn === null || !canEdit ? null : signIn.kind === "available" ? (
          <Row gap="sm" justify="between" align="center">
            <Text size="sm" tone="muted">
              {!entry.isConnected
                ? `Sign in to ${entry.name} to connect it.`
                : item.displayHint === null
                  ? `Signed in to ${entry.name}. Sign in again to switch accounts.`
                  : `Signed in as ${item.displayHint}. Sign in again to switch accounts.`}
            </Text>
            <ButtonLink href={signIn.href} size="sm" variant="primary" className="shrink-0">
              {entry.isConnected ? "Sign in again" : signIn.label}
            </ButtonLink>
          </Row>
        ) : (
          <Text size="sm" tone="muted">
            {signIn.reason}
          </Text>
        )}

        {canEdit && signIn === null && !hasNoFields ? (
          <Stack gap="md">
            <ConnectionSetupGuide providerId={item.id} />
            <ProviderCredentialForm
              target={target}
              fields={item.fields}
              isConnected={entry.isConnected}
              {...(item.docsUrl === null ? {} : { docsUrl: item.docsUrl })}
              onSaved={() => setTestResult(null)}
              onCancel={() => onOpenChange(false)}
            />
            {item.docsUrl === null ? null : (
              <ExternalLink
                href={item.docsUrl}
                size="xs"
                startIcon={<Icon icon={Link04Icon} size="xs" />}
              >
                {entry.isConnected
                  ? `Open the ${entry.name} console`
                  : "Where to find these values"}
              </ExternalLink>
            )}
          </Stack>
        ) : null}

        {!canEdit ? (
          <Text size="sm" tone="muted">
            Only an owner or admin can connect or change a provider.
          </Text>
        ) : null}

        {entry.isConnected && canEdit ? (
          <Stack gap="sm" className="mt-auto">
            <Divider subtle />
            <Row gap="sm" justify="between" align="center" wrap={false}>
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
        ) : null}
      </SheetBody>
    </Drawer>
  );
}
