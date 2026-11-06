import { PageBody, PageHeader } from "@voxai/ui";
import { ADVANCED_SECTION_IDS } from "../../../lib/advanced-settings";
import { AdvancedSettingsPreview } from "./AdvancedSettingsPreview";

/**
 * Development only: the Advanced settings sheet on a stand-in agent. Nothing here reads or
 * writes real data.
 *
 * `?open=1` opens the sheet on arrival and `?q=silence` starts its search with that word.
 * `?error=1` makes two fields read as refused by a save, which opens their sections, and
 * `?focus=phone-behaviour` (any section id) opens and scrolls to that section.
 */
export default async function AdvancedSettingsPreviewPage({
  searchParams,
}: {
  readonly searchParams: Promise<{
    readonly open?: string;
    readonly q?: string;
    readonly error?: string;
    readonly focus?: string;
  }>;
}) {
  const { open, q, error, focus } = await searchParams;
  return (
    <PageBody>
      <PageHeader
        title="Advanced settings"
        description="The minor settings of an agent, behind one sheet."
      />
      <AdvancedSettingsPreview
        startOpen={open === "1"}
        query={q ?? ""}
        withErrors={error === "1"}
        focusSection={ADVANCED_SECTION_IDS.find((id) => id === focus)}
      />
    </PageBody>
  );
}
