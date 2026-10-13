import type { Metadata } from "next";
import { PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Card, Heading, HelpText, Icon, PageBody, PageHeader, Row, Stack, Text } from "@voxai/ui";
import { providerKinds, providers, type Provider, type ProviderKind } from "@voxai/core";
import { listCredentials } from "@voxai/db";
import { canVerify, verificationUnavailableReason } from "@voxai/providers";
import { ComingSoonProviderCard } from "../../../../components/ComingSoonProviderCard";
import { ProviderCard } from "../../../../components/ProviderCard";
import { canAdminister, requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Providers" };

/**
 * Provider credentials.
 *
 * The keys for the four things a call needs: transcription, a model, speech, and a
 * carrier. Until one of each is connected an agent cannot take a call at all, which is
 * why onboarding points here first.
 *
 * ## What this page can and cannot show
 *
 * Every credential is encrypted before it reaches the database and is never read back
 * for display. `listCredentials` returns six metadata columns and no ciphertext, so
 * what reaches the browser is: which providers have a row, the masked tail of each
 * secret, whether a test has passed, and the last failure's message. There is no code
 * path from this page to a plaintext key — `testCredential` decrypts one on the server
 * and never returns it.
 *
 * ## Why it is grouped by kind rather than alphabetically
 *
 * A workspace needs *one of each kind*, not all thirty. Grouping by what a provider
 * does in a call makes a missing capability visible as an empty group, where one long
 * list would hide it: nobody scanning thirty names notices that none of them is a
 * carrier. The count on each group heading is the same information stated as a number.
 */

/**
 * What each kind does in a call, and what happens without one.
 *
 * On the group heading rather than in a tooltip, because someone arriving here for the
 * first time does not know what "STT" is and should not have to hover to find out.
 */
const KIND_COPY = {
  stt: {
    title: "Transcription",
    description: "Turns what the caller says into text, as they say it.",
  },
  llm: {
    title: "Models",
    description: "Decides what the agent says next.",
  },
  tts: {
    title: "Speech",
    description: "Turns the agent's replies into audio.",
  },
  telephony: {
    title: "Telephony",
    description: "Places and receives the calls themselves.",
  },
} satisfies Record<ProviderKind, { title: string; description: string }>;

/*
  Widened to the `Provider` union deliberately.

  `providers[kind]` is a union of `as const` arrays whose members are literal types,
  and a literal only carries `docsUrl` if that provider happens to declare one — so
  reading `provider.docsUrl` off the raw value is a type error on the members that
  omit it. `ProviderBase` declares `docsUrl?: string`, which is the shape this page
  actually wants. An assertion would have silenced the same error while giving up the
  check that the other fields are present.
*/
function catalogueFor(kind: ProviderKind): readonly Provider[] {
  return providers[kind];
}

function runnableIn(kind: ProviderKind): readonly Provider[] {
  return catalogueFor(kind).filter((provider) => provider.runnable);
}

function comingSoonIn(kind: ProviderKind): readonly Provider[] {
  return catalogueFor(kind).filter((provider) => !provider.runnable);
}

export default async function ProviderSettingsPage() {
  const { workspace } = await requireWorkspace("/settings/providers");
  const canEdit = canAdminister(workspace.role);

  /*
    One query for the whole page rather than one per provider.

    Thirty providers would otherwise be thirty round trips, and the answer is a single
    workspace-scoped read of a table with at most one row per provider. Keyed by
    provider id below, which is what the unique index on (workspace, provider)
    guarantees is unambiguous.
  */
  const credentials = await listCredentials({ workspaceId: workspace.id });
  const byProvider = new Map(credentials.map((credential) => [credential.provider, credential]));

  const connectedCount = credentials.length;

  return (
    <PageBody>
      <PageHeader
        eyebrow="Settings"
        title="Providers"
        description="Your keys for transcription, models, speech, and telephony. Stored encrypted, and never shown again after you save them."
      />

      {/*
        The one thing worth saying once, at the top, rather than on every card: a key
        typed here cannot be read back. That is unusual enough that stating it prevents
        the support question, and it explains why the fields below are empty on a
        provider that is plainly connected.
      */}
      <Card elevation="flat" tone="accent">
        <Stack gap="sm">
          <Text size="sm">
            Keys are encrypted with a master key held outside the database, so a database backup on
            its own cannot reveal them. VoxAI keeps only the last four characters to help you tell
            two keys apart.
          </Text>
          <Text size="xs" tone="muted">
            {canEdit
              ? "Nobody can read a key back, including you and us. A lost key is replaced rather than recovered."
              : "Only an owner or admin can connect or change a provider."}
          </Text>
        </Stack>
      </Card>

      {connectedCount === 0 ? (
        <HelpText>
          Nothing is connected yet. A call needs a transcriber, a model, a voice, and a carrier, so
          connect one from each group below.
        </HelpText>
      ) : null}

      {providerKinds.map((kind) => {
        const kindProviders = runnableIn(kind);
        const connectedInKind = kindProviders.filter((provider) =>
          byProvider.has(provider.id),
        ).length;

        return (
          <Stack key={kind} gap="md" as="section" aria-labelledby={`provider-kind-${kind}`}>
            <Stack gap="xs">
              <Row gap="sm" align="baseline">
                <Heading level={2} size="sm" id={`provider-kind-${kind}`}>
                  {KIND_COPY[kind].title}
                </Heading>
                {/*
                  Plain text rather than a badge. A badge here would compete with the
                  per-card status badges, which carry the state that actually needs
                  attention.
                */}
                <Text size="xs" tone="subtle" tabular>
                  {connectedInKind} of {kindProviders.length} connected
                </Text>
              </Row>
              <Text size="xs" tone="muted">
                {KIND_COPY[kind].description}
              </Text>
            </Stack>

            {/*
              A grid rather than a list, and that is a deliberate retreat from `role="list"`.

              A `Card` cannot render a `ul`, so the honest options were a labelled
              region of articles or a `div` wearing list ARIA over `li` children that
              have no list parent — which is the version screen readers handle
              inconsistently. The section above is already labelled by its heading and
              states its own count in text, so the grouping and the size are both
              announced without borrowing semantics the markup cannot back up.

              `Row` with a grid template so the cards go two-up on a wide screen and
              one-up on a phone without a second layout.
            */}
            <Row gap="md" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
              {kindProviders.map((provider) => {
                const stored = byProvider.get(provider.id);
                const isTestable = canVerify(kind, provider.id);

                return (
                  <ProviderCard
                    key={`${kind}:${provider.id}`}
                    target={{ kind, provider: provider.id }}
                    name={provider.name}
                    fields={provider.credentials}
                    {...(provider.docsUrl === undefined ? {} : { docsUrl: provider.docsUrl })}
                    displayHint={stored?.displayHint ?? null}
                    verifiedAt={stored?.verifiedAt ?? null}
                    lastErrorMessage={stored?.lastErrorMessage ?? null}
                    isConnected={stored !== undefined}
                    isTestable={isTestable}
                    {...(isTestable
                      ? {}
                      : { untestableReason: verificationUnavailableReason(provider.id) })}
                    canEdit={canEdit}
                  />
                );
              })}
            </Row>
          </Stack>
        );
      })}

      {/*
        Separate from the groups above so nothing here reads as connectable. These are
        in the catalogue without an adapter; listing them tells someone looking for one
        that it is planned rather than missing.
      */}
      <Stack gap="md" as="section" aria-labelledby="provider-coming-soon">
        <Stack gap="xs">
          <Heading level={2} size="sm" id="provider-coming-soon">
            Coming soon
          </Heading>
          <Text size="xs" tone="muted">
            VoxAI cannot run calls on these yet, so they cannot be connected or chosen for an agent.
          </Text>
        </Stack>

        {providerKinds.map((kind) => {
          const comingSoon = comingSoonIn(kind);
          if (comingSoon.length === 0) {
            return null;
          }
          return (
            <Stack key={kind} gap="sm">
              <Text size="xs" tone="subtle">
                {KIND_COPY[kind].title}
              </Text>
              <Row gap="md" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
                {comingSoon.map((provider) => (
                  <ComingSoonProviderCard key={`${kind}:${provider.id}`} name={provider.name} />
                ))}
              </Row>
            </Stack>
          );
        })}
      </Stack>

      <Row gap="xs" align="center">
        <Icon icon={PlugSocketIcon} size="xs" />
        <Text size="xs" tone="subtle">
          Connecting a provider makes it available to every agent in this workspace. Agents choose
          which one to use in their own settings.
        </Text>
      </Row>
    </PageBody>
  );
}
