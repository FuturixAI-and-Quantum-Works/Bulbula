import { Callout, PageBody, PageHeader } from "@voxai/ui";
import { AgentCreatePreview, type CreateMode } from "./AgentCreatePreview";

/**
 * Development only: the create page with sample data, so it can be reviewed without signing
 * in or touching a workspace. Nothing here reads or writes real data.
 *
 * `?connected=openai,deepgram` sets which providers are connected (default: six of them, and
 * `?connected=` alone is none). `?create=taken|error|ok` sets how Create answers. The
 * default, `taken`, refuses with a name that is already used.
 */

const ALL_PROVIDERS = ["openai", "deepgram", "elevenlabs", "sarvam", "groq", "cartesia"];

function createMode(value: string | undefined): CreateMode {
  return value === "error" || value === "ok" ? value : "taken";
}

export default async function AgentCreatePreviewPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly connected?: string; readonly create?: string }>;
}) {
  const { connected, create } = await searchParams;
  const providers =
    connected === undefined
      ? ALL_PROVIDERS
      : connected
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id !== "");

  return (
    <PageBody>
      <PageHeader
        title="New agent"
        description="Pick a starting point, check the voice, and create it. Everything here can be changed later."
      />
      <Callout tone="info" title="Preview only">
        Nothing here reaches a server. Add ?connected=openai,deepgram to change what is connected,
        and ?create=error or ?create=ok to change how Create answers.
      </Callout>
      <AgentCreatePreview
        key={`${providers.join(",")}:${createMode(create)}`}
        connected={providers}
        mode={createMode(create)}
      />
    </PageBody>
  );
}
