import type { Metadata } from "next";
import { findProvider, type RateKind } from "@voxai/core";
import { getDb, listCredentials } from "@voxai/db";
import { Callout, Card, PageBody, PageHeader, Text } from "@voxai/ui";
import { ProviderRatesForm, type RateRow } from "../../../../components/ProviderRatesForm";
import { loadRates, RATE_CURRENCIES } from "../../../../lib/call-costs";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Costs" };

/** Which kinds of usage each kind of provider is priced by. */
const KINDS_BY_PROVIDER_KIND = {
  stt: ["stt"],
  llm: ["llm_input", "llm_output"],
  tts: ["tts"],
  telephony: ["telephony"],
} as const satisfies Record<string, readonly RateKind[]>;

/**
 * What the workspace pays its providers, so each call and campaign can show its cost.
 *
 * Only providers the workspace has connected are listed, since those are the ones its
 * calls can use. A provider in more than one role (Sarvam for hearing, thinking and
 * speaking) appears once per role, each with its own unit.
 */
export default async function CostsSettingsPage() {
  const { workspace } = await requireWorkspace("/settings/costs");
  const [credentials, rates] = await Promise.all([
    listCredentials({ workspaceId: workspace.id }),
    loadRates(getDb(), workspace.id),
  ]);
  const connected = new Set(credentials.map((credential) => credential.provider));

  const rows: RateRow[] = (["stt", "llm", "tts", "telephony"] as const).flatMap((providerKind) =>
    [...connected].flatMap((provider) => {
      const entry = findProvider(providerKind, provider);
      if (entry === undefined) return [];
      return KINDS_BY_PROVIDER_KIND[providerKind].map((kind) => ({
        provider,
        providerName: entry.name,
        kind,
      }));
    }),
  );

  return (
    <PageBody className="max-w-3xl">
      <PageHeader
        eyebrow="Settings"
        title="Costs"
        description="What your providers charge, so every call and campaign shows what it cost. Enter the rates from your own plans; Bulbula does not see your provider bills."
      />
      {!canAdminister(workspace.role) ? (
        <Callout tone="info" title="Only an owner or admin can change rates" />
      ) : rows.length === 0 ? (
        <Callout tone="info" title="No providers connected yet">
          Connect your speech, model, voice and phone providers on the Connections page, then set
          what each charges here.
        </Callout>
      ) : (
        <Card padding="lg">
          <ProviderRatesForm
            rows={rows}
            rates={rates}
            currency={workspace.currency}
            currencies={RATE_CURRENCIES}
          />
        </Card>
      )}
      <Text size="xs" tone="muted">
        Usage is measured on each call: seconds of caller audio sent for transcription, model
        tokens as the provider reports them, characters sent to the voice, and the length of the
        call on the line. Analysing a campaign call afterwards uses a little more of the model,
        which is not included.
      </Text>
    </PageBody>
  );
}
