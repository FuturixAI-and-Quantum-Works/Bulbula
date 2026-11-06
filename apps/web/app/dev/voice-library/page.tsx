import { PageBody, PageHeader } from "@voxai/ui";
import { VoiceLibraryPreview } from "./VoiceLibraryPreview";

/**
 * Development only: the voice section and the voice library with sample voices, so they can
 * be reviewed and heard without signing in. Every play button works; the audio is a tone.
 *
 * `?open=1` opens the library in the third case, the one on ElevenLabs.
 */
export default async function VoiceLibraryPreviewPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly open?: string }>;
}) {
  const { open } = await searchParams;
  return (
    <PageBody>
      <PageHeader title="Voice" description="Hear a voice before choosing it." />
      <VoiceLibraryPreview opensLibrary={open === "1"} />
    </PageBody>
  );
}
