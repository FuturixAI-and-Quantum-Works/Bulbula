import { PageBody } from "@voxai/ui";
import { AgentEditorPreview, type PreviewScenario } from "./AgentEditorPreview";

/**
 * Development only: the agent editor on a stand-in agent. The real actions refuse a visitor
 * with no session, so saving, restoring, binding a number and the rest are answered by
 * stand-ins held in the page. Nothing here reads or writes real data.
 *
 * `?scenario=new` opens an agent that was never saved, with nothing chosen.
 * `?scenario=refuse-card` refuses the first save on the instructions, and
 * `?scenario=refuse-advanced` refuses it on a setting in the sheet only.
 * `?scenario=call` shows a call in progress in the test panel.
 */
export default async function AgentEditorPreviewPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly scenario?: string }>;
}) {
  const { scenario } = await searchParams;
  const known: readonly PreviewScenario[] = [
    "saved",
    "new",
    "refuse-card",
    "refuse-advanced",
    "call",
  ];
  const chosen = known.find((entry) => entry === scenario) ?? "saved";

  return (
    <PageBody>
      <AgentEditorPreview scenario={chosen} />
    </PageBody>
  );
}
