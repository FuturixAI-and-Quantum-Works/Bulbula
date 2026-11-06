import { PageBody, PageHeader, SectionCard } from "@voxai/ui";
import { SheetFrames, StackScenarioCard, type FakeMode } from "./StackPreview";

/**
 * Development only: the Stack card for each way a workspace can be connected, and the
 * connect sheet's states, with stand-ins for the server actions that refuse a visitor with
 * no session. Nothing here reads or writes real data.
 *
 * `?sheet=1` opens the real sheet on the "only OpenAI connected" card.
 * `?fake=fail` makes the key test fail, and `?fake=member` makes saving refuse as it
 * does for a member who is not an owner or admin.
 */
export default async function StackPreviewPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly sheet?: string; readonly fake?: string }>;
}) {
  const { sheet, fake } = await searchParams;
  const mode: FakeMode = fake === "fail" || fake === "member" ? fake : "ok";
  const sheetOpen = sheet === "1";

  return (
    <PageBody>
      <PageHeader title="Stack" description="The speech, model and voice an agent uses." />
      <SectionCard
        id="all"
        title="Everything connected"
        description="Six providers connected, so every layer has choices."
      >
        <StackScenarioCard scenario="all" mode={mode} />
      </SectionCard>
      <SectionCard
        id="openai"
        title="Only OpenAI connected"
        description="One key covers all three layers."
      >
        <StackScenarioCard scenario="openai" mode={mode} startsWithSheetOpen={sheetOpen} />
      </SectionCard>
      <SectionCard
        id="deepgram"
        title="Only Deepgram connected"
        description="Deepgram hears and speaks, so the language model is missing."
      >
        <StackScenarioCard scenario="deepgram" mode={mode} />
      </SectionCard>
      <SectionCard id="none" title="Nothing connected" description="No layer can be served yet.">
        <StackScenarioCard scenario="none" mode={mode} />
      </SectionCard>
      <SectionCard
        id="sheet"
        title="Connect sheet states"
        description="The body of the sheet in each state."
      >
        <SheetFrames />
      </SectionCard>
    </PageBody>
  );
}
