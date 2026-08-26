import type { Metadata } from "next";
import { PlugSocketIcon } from "@hugeicons/core-free-icons";
import { Card, EmptyState, Icon, PageBody, PageHeader, Stack } from "@voxai/ui";
import { requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Providers" };

/**
 * Provider credentials.
 *
 * The keys for the four kinds of provider a call needs: transcription, the model,
 * speech synthesis, and the carrier. Until at least one of each is connected an
 * agent cannot take a call at all, which is why this is the first thing onboarding
 * points at.
 *
 * Every credential is encrypted before it reaches the database and is never read
 * back — the surface that replaces this shows a masked hint such as the last four
 * characters, which is enough to tell two keys apart without decrypting either. So
 * this page can display which providers are connected and whether a test call
 * succeeded, and cannot display a key.
 */
export default async function ProviderSettingsPage() {
  await requireWorkspace("/settings/providers");

  return (
    <PageBody>
      <PageHeader
        eyebrow="Settings"
        title="Providers"
        description="Your keys for transcription, models, speech, and telephony. Stored encrypted, and never shown again after you save them."
      />

      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <EmptyState
            icon={<Icon icon={PlugSocketIcon} size="display" />}
            title="No providers connected"
            description="A call needs a transcriber, a model, a voice, and a carrier. Connect one of each to place your first call, and test each key from here once it is saved."
          />
        </Stack>
      </Card>
    </PageBody>
  );
}
