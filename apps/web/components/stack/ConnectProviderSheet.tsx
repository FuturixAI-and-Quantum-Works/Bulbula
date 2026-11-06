"use client";

import { useId } from "react";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { Button, Drawer, Icon, SheetFooter, Stack, Text } from "@voxai/ui";
import { saveCredential, testCredential } from "../../app/(dashboard)/connections/actions";
import { connectChoices, STACK_LAYER_COPY, type StackKind } from "../../lib/stack-layers";
import { ConnectProviderChooser } from "./ConnectProviderChooser";
import { ConnectProviderDone } from "./ConnectProviderDone";
import { ConnectProviderForm } from "./ConnectProviderForm";
import { useConnectProvider, type ConnectActions } from "./use-connect-provider";

/**
 * A right-hand sheet to connect a provider without leaving the page: pick one if none was
 * named, type its key, and have it tested before the sheet says it is connected.
 *
 * It saves and tests through the Connections page's own actions, so who may connect a
 * provider is decided there. A member who is not an owner or admin gets that refusal as the
 * form's message, and nothing is stored. On success the page's connections are refreshed, so
 * the `connectedProviders` the server gives the page already includes the new provider, and
 * `onConnected` tells the caller which one.
 *
 * `kind` is the layer the person was choosing for. It matters for a provider whose layers
 * ask for different keys, and narrows the list when no provider is named.
 */

export type ConnectProviderSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The provider to connect, or null to choose one from a list. */
  providerId: string | null;
  kind?: StackKind | null | undefined;
  /** Provider ids already connected, so the list offers only what is left. */
  connectedProviders?: readonly string[] | undefined;
  onConnected?: ((providerId: string) => void) | undefined;
  /** Stand-ins for the two server actions, for the dev preview and tests. */
  actions?: ConnectActions | undefined;
};

const REAL_ACTIONS: ConnectActions = { save: saveCredential, test: testCredential };

const INTRO = "Add a key once and its models show up in every list.";

export function ConnectProviderSheet({
  open,
  onOpenChange,
  providerId,
  kind = null,
  connectedProviders = [],
  onConnected,
  actions = REAL_ACTIONS,
}: ConnectProviderSheetProps) {
  const formId = useId();
  const flow = useConnectProvider({
    open,
    providerId,
    kind,
    connectedProviders,
    actions,
    onConnected,
  });
  const { target, phase } = flow;
  const isWorking = phase.step === "saving" || phase.step === "testing";
  const canGoBack = providerId === null && flow.chosen !== null && phase.step !== "connected";

  const title =
    target === null
      ? kind === null
        ? "Connect a provider"
        : `Connect a ${STACK_LAYER_COPY[kind].noun.toLowerCase()} provider`
      : phase.step === "connected"
        ? `${target.provider.name} connected`
        : `Connect ${target.provider.name}`;

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      side="end"
      className="w-(--container-form)"
    >
      <Stack gap="xl" grow className="px-4 pb-4">
        <Text size="sm" tone="subtle">
          {INTRO}
        </Text>
        {target === null ? (
          <ConnectProviderChooser
            choices={connectChoices(connectedProviders, kind)}
            onChoose={flow.choose}
          />
        ) : phase.step === "connected" ? (
          <ConnectProviderDone
            providerId={target.provider.id}
            providerName={target.provider.name}
            layers={target.serves}
            note={phase.note}
          />
        ) : (
          <ConnectProviderForm
            providerName={target.provider.name}
            serves={target.serves}
            fields={target.fields}
            docsUrl={target.provider.docsUrl}
            isConnected={target.isConnected}
            values={flow.values}
            onValueChange={flow.setValue}
            error={phase.step === "editing" ? phase.error : null}
            isWorking={isWorking}
            formId={formId}
            onSubmit={() => void flow.submit()}
          />
        )}
      </Stack>

      <SheetFooter>
        {canGoBack ? (
          <Button
            variant="ghost"
            onClick={flow.back}
            disabled={isWorking}
            startIcon={<Icon icon={ArrowLeft01Icon} />}
          >
            Back
          </Button>
        ) : null}
        {phase.step === "connected" ? (
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            {target === null ? null : (
              <Button
                type="submit"
                form={formId}
                variant="primary"
                loading={isWorking}
                disabled={!flow.canSubmit}
              >
                {phase.step === "saving"
                  ? "Saving key"
                  : phase.step === "testing"
                    ? "Testing key"
                    : "Test and connect"}
              </Button>
            )}
          </>
        )}
      </SheetFooter>
    </Drawer>
  );
}
