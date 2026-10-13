import { PageBody, PageHeader, Text } from "@voxai/ui";
import { providerKinds } from "@voxai/core";
import { listCredentials } from "@voxai/db";
import { canVerify, verificationUnavailableReason } from "@voxai/providers";
import { ConnectionsList } from "./ConnectionsList";
import { ConnectionsSummary } from "./ConnectionsSummary";
import {
  comingSoonItems,
  otherKindsServedBy,
  runnableIn,
  type ConnectionItem,
} from "../lib/connections";
import { getProviderUsage, usageKey } from "../lib/provider-usage";

/**
 * The contents of the Connections page, for whichever route renders it.
 *
 * The route owns the session: it resolves the workspace, decides who may edit, and
 * passes both in. This component owns everything below that, so moving the page to
 * another URL means changing one file that calls it.
 *
 * ## What reaches the browser
 *
 * Every credential is encrypted before it reaches the database and is never read back
 * for display. `listCredentials` returns metadata columns and no ciphertext, so what
 * the client component receives is which providers have a row, the masked tail of each
 * secret, whether a test has passed, and the last failure's message. There is no path
 * from this page to a plaintext key.
 *
 * ## One query each, not one per provider
 *
 * The page lists every runnable provider in four layers. Reading credentials and usage
 * once and joining in memory keeps that at three round trips whatever the catalogue
 * grows to.
 */

export type ConnectionsViewProps = {
  workspaceId: string;
  /** Whether the signed-in user may connect, test and disconnect providers. */
  canEdit: boolean;
};

export async function ConnectionsView({ workspaceId, canEdit }: ConnectionsViewProps) {
  const [credentials, usage] = await Promise.all([
    listCredentials({ workspaceId }),
    getProviderUsage(workspaceId),
  ]);
  const byProvider = new Map(credentials.map((credential) => [credential.provider, credential]));

  const items: ConnectionItem[] = providerKinds.flatMap((kind) =>
    runnableIn(kind).map((provider): ConnectionItem => {
      const stored = byProvider.get(provider.id);
      const isTestable = canVerify(kind, provider.id);
      return {
        kind,
        id: provider.id,
        name: provider.name,
        fields: provider.credentials,
        docsUrl: provider.docsUrl ?? null,
        isConnected: stored !== undefined,
        displayHint: stored?.displayHint ?? null,
        verifiedAt: stored?.verifiedAt ?? null,
        lastErrorMessage: stored?.lastErrorMessage ?? null,
        isTestable,
        untestableReason: isTestable ? null : verificationUnavailableReason(provider.id),
        agentCount: usage.agentCounts.get(usageKey(kind, provider.id)) ?? 0,
        // Counted on the model row only: a base embeds through a key, not through a
        // layer, and showing it three times for OpenAI would triple-count it.
        knowledgeBaseCount: kind === "llm" ? (usage.knowledgeBaseCounts.get(provider.id) ?? 0) : 0,
        alsoCovers: otherKindsServedBy(kind, provider.id),
      };
    }),
  );

  return (
    <PageBody>
      <PageHeader
        title="Connections"
        description="The accounts VoxAI uses to place a call: a model, transcription, a voice and a carrier."
      />

      <ConnectionsSummary items={items} />

      <ConnectionsList items={items} comingSoon={comingSoonItems()} canEdit={canEdit} />

      <Text size="xs" tone="subtle">
        {canEdit
          ? "Keys are encrypted with a master key held outside the database, and nobody can read one back, including you and us. A lost key is replaced rather than recovered. Connecting a provider makes it available to every agent in this workspace."
          : "Only an owner or admin can connect or change a provider."}
      </Text>
    </PageBody>
  );
}
