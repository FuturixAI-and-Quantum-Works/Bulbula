"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CredentialField, Provider } from "@voxai/core";
import type {
  CredentialActionResult,
  ProviderTarget,
  TestConnectionResult,
} from "../../app/(dashboard)/connections/actions";
import {
  connectTarget,
  layersConnectedBy,
  type ConnectChoice,
  type StackKind,
} from "../../lib/stack-layers";

/**
 * Connecting a provider from inside the page: choosing one, typing its key, saving it and
 * testing it, with where that has got to.
 *
 * The two server actions are the same ones the Connections page uses, so the role check, the
 * field validation and the secret handling are theirs and not repeated here. They arrive as
 * `actions` so the dev preview and tests can stand in for them; the sheet passes the real ones.
 */

export type ConnectActions = {
  save: (target: ProviderTarget, values: Record<string, string>) => Promise<CredentialActionResult>;
  test: (target: ProviderTarget) => Promise<TestConnectionResult>;
};

export type ConnectError = {
  readonly message: string;
  /** The field the server rejected, when it was one. */
  readonly field: string | null;
};

export type ConnectPhase =
  | { readonly step: "editing"; readonly error: ConnectError | null }
  | { readonly step: "saving" }
  | { readonly step: "testing" }
  | { readonly step: "connected"; readonly note: string | null };

type ConnectState = {
  readonly chosen: ConnectChoice | null;
  readonly values: Readonly<Record<string, string>>;
  readonly phase: ConnectPhase;
};

const FRESH: ConnectState = { chosen: null, values: {}, phase: { step: "editing", error: null } };

export type ConnectTargetView = {
  readonly provider: Provider;
  readonly kind: StackKind;
  readonly serves: readonly StackKind[];
  readonly fields: readonly CredentialField[];
  readonly isConnected: boolean;
};

export type UseConnectProviderInput = {
  open: boolean;
  /** The provider the sheet was opened for, or null to choose one from a list. */
  providerId: string | null;
  /** The layer the person was choosing for, which picks the fields when a provider differs by layer. */
  kind: StackKind | null;
  connectedProviders: readonly string[];
  actions: ConnectActions;
  onConnected: ((providerId: string) => void) | undefined;
};

const UNEXPECTED = "Something went wrong while connecting. Try again.";

export function useConnectProvider({
  open,
  providerId,
  kind,
  connectedProviders,
  actions,
  onConnected,
}: UseConnectProviderInput) {
  const router = useRouter();
  const [state, setState] = useState<ConnectState>(FRESH);
  const [wasOpen, setWasOpen] = useState(open);

  // Each opening starts from the beginning. Done while rendering rather than in an effect,
  // so the panel never paints the last opening's key or result for a frame.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setState(FRESH);
  }

  const activeId = providerId ?? state.chosen?.providerId ?? null;
  const activeKind = providerId === null ? (state.chosen?.kind ?? null) : kind;
  const resolved = activeId === null ? null : connectTarget(activeId, activeKind);
  const target: ConnectTargetView | null =
    resolved === null
      ? null
      : {
          provider: resolved.provider,
          kind: resolved.kind,
          serves: layersConnectedBy(resolved.provider.id, resolved.kind),
          fields: resolved.provider.credentials,
          isConnected: connectedProviders.includes(resolved.provider.id),
        };

  function setPhase(phase: ConnectPhase): void {
    setState((current) => ({ ...current, phase }));
  }

  function choose(choice: ConnectChoice): void {
    setState({ chosen: choice, values: {}, phase: { step: "editing", error: null } });
  }

  function back(): void {
    setState(FRESH);
  }

  function setValue(key: string, value: string): void {
    setState((current) => ({ ...current, values: { ...current.values, [key]: value } }));
  }

  const hasRequiredValues =
    target !== null &&
    target.fields
      .filter((field) => field.optional !== true)
      .every((field) => (state.values[field.key] ?? "").trim() !== "");
  const hasAnyValue = Object.values(state.values).some((value) => value.trim() !== "");
  const canSubmit = target !== null && (target.isConnected ? hasAnyValue : hasRequiredValues);

  async function submit(): Promise<void> {
    if (target === null) return;
    const request: ProviderTarget = { kind: target.kind, provider: target.provider.id };
    try {
      setPhase({ step: "saving" });
      const saved = await actions.save(request, { ...state.values });
      if (saved.status === "error") {
        setPhase({
          step: "editing",
          error: { message: saved.message, field: saved.field ?? null },
        });
        return;
      }
      // The key is stored now, whatever the test says, so the page's connections are
      // brought up to date before the test rather than after.
      router.refresh();

      setPhase({ step: "testing" });
      const tested = await actions.test(request);
      if (tested.status === "failed") {
        setPhase({
          step: "editing",
          error: {
            message: `Bulbula saved the key, but ${target.provider.name} did not accept it. ${tested.message}`,
            field: null,
          },
        });
        return;
      }
      setState((current) => ({
        ...current,
        values: {},
        phase: { step: "connected", note: tested.status === "untestable" ? tested.reason : null },
      }));
      onConnected?.(target.provider.id);
    } catch (error) {
      setPhase({ step: "editing", error: { message: UNEXPECTED, field: null } });
      throw error;
    }
  }

  return {
    phase: state.phase,
    values: state.values,
    target,
    canSubmit,
    chosen: state.chosen,
    choose,
    back,
    setValue,
    submit,
  };
}
