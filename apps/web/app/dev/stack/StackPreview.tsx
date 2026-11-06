"use client";

import { useState } from "react";
import { Callout, Stack, Text } from "@voxai/ui";
import { ConnectProviderChooser } from "../../../components/stack/ConnectProviderChooser";
import { ConnectProviderDone } from "../../../components/stack/ConnectProviderDone";
import { ConnectProviderForm } from "../../../components/stack/ConnectProviderForm";
import { StackSection } from "../../../components/stack/StackSection";
import type { ConnectActions } from "../../../components/stack/use-connect-provider";
import { connectChoices, connectTarget } from "../../../lib/stack-layers";
import type { StackSlots } from "../../../lib/stack-presets";

/**
 * Development only: client pieces of the stack preview. The server actions refuse a
 * visitor with no session, so the connect sheet is given stand-ins that answer after a
 * short wait, and the static frames show each state of the sheet's body with fixed values.
 */

export type FakeMode = "ok" | "fail" | "member";

const LATENCY_MS = 700;

function wait(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LATENCY_MS);
  });
}

export function fakeActions(mode: FakeMode): ConnectActions {
  return {
    save: async () => {
      await wait();
      return mode === "member"
        ? { status: "error", message: "Only an owner or admin can change provider credentials." }
        : { status: "saved" };
    },
    test: async () => {
      await wait();
      return mode === "fail"
        ? { status: "failed", message: "The provider answered 401 Unauthorized." }
        : { status: "verified" };
    },
  };
}

const FULL_STACK: StackSlots = {
  stt: { provider: "openai", model: "gpt-4o-mini-transcribe" },
  llm: { provider: "openai", model: "gpt-4.1-mini" },
  tts: { provider: "openai", model: "gpt-4o-mini-tts" },
};

const MIXED_STACK: StackSlots = {
  stt: { provider: "deepgram", model: "nova-3" },
  llm: { provider: "openai", model: "gpt-4.1-mini" },
  tts: { provider: "elevenlabs", model: "eleven_turbo_v2_5" },
};

const EMPTY_STACK: StackSlots = {
  stt: { provider: "", model: "" },
  llm: { provider: "", model: "" },
  tts: { provider: "", model: "" },
};

export type StackScenario = "all" | "openai" | "deepgram" | "none";

type Scenario = {
  readonly connected: readonly string[];
  readonly start: StackSlots;
  readonly language: string;
};

const SCENARIOS = {
  all: {
    connected: ["openai", "deepgram", "elevenlabs", "sarvam", "groq", "cartesia"],
    start: MIXED_STACK,
    language: "en-US",
  },
  openai: { connected: ["openai"], start: FULL_STACK, language: "en-US" },
  deepgram: { connected: ["deepgram"], start: MIXED_STACK, language: "en-US" },
  none: { connected: [], start: EMPTY_STACK, language: "en-US" },
} as const satisfies Record<StackScenario, Scenario>;

export function StackScenarioCard({
  scenario,
  mode,
  startsWithSheetOpen = false,
}: {
  scenario: StackScenario;
  mode: FakeMode;
  startsWithSheetOpen?: boolean;
}) {
  const { connected, start, language } = SCENARIOS[scenario];
  const [value, setValue] = useState<StackSlots>(start);
  return (
    <StackSection
      value={value}
      onChange={setValue}
      connectedProviders={connected}
      language={language}
      actions={fakeActions(mode)}
      startsWithSheetOpen={startsWithSheetOpen}
    />
  );
}

const noop = (): void => undefined;

function formFrame(error: { message: string; field: string | null } | null, isWorking: boolean) {
  const target = connectTarget("openai", "llm");
  if (target === null) return null;
  return (
    <ConnectProviderForm
      providerName={target.provider.name}
      serves={["stt", "llm", "tts"]}
      fields={target.provider.credentials}
      docsUrl={target.provider.docsUrl}
      isConnected={false}
      values={isWorking ? { apiKey: "sk-proj-example-key" } : {}}
      onValueChange={noop}
      error={error}
      isWorking={isWorking}
      formId={`frame-${error === null ? "idle" : "error"}-${isWorking ? "work" : "rest"}`}
      onSubmit={noop}
    />
  );
}

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack gap="sm">
      <Text size="sm" weight="medium" tone="muted">
        {title}
      </Text>
      {children}
    </Stack>
  );
}

/** The sheet's body in each state, at the sheet's own width. */
export function SheetFrames() {
  return (
    <Stack gap="xl">
      <Frame title="Choosing a provider">
        <ConnectProviderChooser choices={connectChoices(["openai"], null)} onChoose={noop} />
      </Frame>
      <Frame title="Key form, idle">{formFrame(null, false)}</Frame>
      <Frame title="Key form, working">{formFrame(null, true)}</Frame>
      <Frame title="Key form, rejected">
        {formFrame(
          {
            message:
              "Bulbula saved the key, but OpenAI did not accept it. The provider answered 401.",
            field: null,
          },
          false,
        )}
      </Frame>
      <Frame title="Connected">
        <ConnectProviderDone
          providerId="openai"
          providerName="OpenAI"
          layers={["stt", "llm", "tts"]}
          note={null}
        />
      </Frame>
      <Frame title="Connected, key could not be tested">
        <ConnectProviderDone
          providerId="deepgram"
          providerName="Deepgram"
          layers={["stt", "tts"]}
          note="Bulbula cannot test this provider from here, so the key is saved but unchecked."
        />
      </Frame>
      <Callout tone="info" title="Preview only">
        Nothing here reaches a server. Add ?fake=fail or ?fake=member to see the sheet's errors.
      </Callout>
    </Stack>
  );
}
