import { PageBody, PageHeader } from "@voxai/ui";
import { AgentSetup } from "../../../components/agent-setup/AgentSetup";

/**
 * Development only: the agent setup flow with sample data, so its steps can be
 * reviewed without signing in or touching a workspace. Nothing here reads or writes
 * real data; creating an agent from this page is refused by the server for want of a
 * session.
 */
export default async function AgentSetupPreviewPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly step?: string }>;
}) {
  const { step } = await searchParams;
  const initialStep = Math.min(Math.max(Number(step ?? "0") || 0, 0), 3);
  return (
    <PageBody>
      <PageHeader
        eyebrow="Development only"
        title="Set up your agent"
        description="Four short steps. You can change everything afterwards."
      />
      <AgentSetup
        connectedProviders={["sarvam", "vobiz", "twilio", "exa", "cal-com"]}
        numbers={[
          {
            id: "00000000-0000-4000-8000-000000000001",
            e164: "+918065354620",
            label: "Main line",
            inboundAgentId: null,
          },
        ]}
        mcpServers={[
          {
            id: "00000000-0000-4000-8000-000000000002",
            name: "HubSpot",
            toolNames: ["search_contacts", "create_note", "update_deal"],
            tools: [
              { name: "search_contacts", description: "Find contacts by name, email or phone." },
              { name: "create_note", description: "Add a note to a contact." },
              { name: "update_deal", description: "Change a deal's stage or amount." },
            ],
            lastErrorMessage: null,
          },
        ]}
        tools={[]}
        knowledgeBases={[]}
        redirectUri="https://vox.example.com/api/mcp/oauth/callback"
        initialStep={initialStep}
      />
    </PageBody>
  );
}
