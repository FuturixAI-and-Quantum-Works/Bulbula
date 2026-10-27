/**
 * Hosted MCP servers worth offering by name on the Tools page, so connecting HubSpot is
 * a click rather than a hunt for its endpoint.
 *
 * Each entry's URL and sign-in were checked against the vendor's live metadata in
 * October 2026. `signIn` says what a workspace has to do:
 *
 * - `oauth`: the server lets Bulbula register itself, so the person only signs in.
 * - `oauth_app`: the server accepts only apps registered with it in advance, so the
 *   workspace creates one there and gives Bulbula its client ID and secret. `setup` says
 *   where, and the redirect URL it needs is shown beside the fields.
 *
 * Servers that only approved clients may use (Slack, Intercom without a support
 * request, Zapier's OAuth) are left out: listing them would offer a button that fails.
 */

export type McpDirectoryEntry = {
  readonly id: string;
  readonly name: string;
  /** What an agent can do with it, in a few words. */
  readonly description: string;
  readonly url: string;
  readonly signIn: "oauth" | "oauth_app";
  /** For `oauth_app`: where the app is created, as words and a link. */
  readonly setup?: { readonly instructions: string; readonly docsUrl: string };
  /** Something a workspace should know before connecting, such as an admin step. */
  readonly note?: string;
};

export const mcpDirectory = [
  {
    id: "hubspot",
    name: "HubSpot",
    description: "Look up and update contacts, companies, deals and tickets.",
    url: "https://mcp.hubspot.com",
    signIn: "oauth_app",
    setup: {
      instructions:
        "In HubSpot, go to Development, then MCP Connectors, and create one. Add the redirect URL below, then copy its client ID and client secret here.",
      docsUrl:
        "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server",
    },
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search and read pages, and add notes from a call.",
    url: "https://mcp.notion.com/mcp",
    signIn: "oauth",
  },
  {
    id: "linear",
    name: "Linear",
    description: "Find and create issues.",
    url: "https://mcp.linear.app/mcp",
    signIn: "oauth",
  },
  {
    id: "atlassian",
    name: "Jira and Confluence",
    description: "Find and create Jira issues, and search Confluence.",
    url: "https://mcp.atlassian.com/v2/mcp",
    signIn: "oauth",
    note: "An Atlassian admin must first add this site's domain to the organisation's allowed MCP domains.",
  },
  {
    id: "monday",
    name: "monday.com",
    description: "Read and update boards and items.",
    url: "https://mcp.monday.com/mcp",
    signIn: "oauth",
  },
  {
    id: "airtable",
    name: "Airtable",
    description: "Look up and add records in your bases.",
    url: "https://mcp.airtable.com/mcp",
    signIn: "oauth",
  },
  {
    id: "attio",
    name: "Attio",
    description: "Look up and update people, companies and deals.",
    url: "https://mcp.attio.com/mcp",
    signIn: "oauth",
  },
  {
    id: "close",
    name: "Close",
    description: "Look up leads and log calls in your CRM.",
    url: "https://mcp.close.com/mcp",
    signIn: "oauth",
  },
  {
    id: "pipedrive",
    name: "Pipedrive",
    description: "Look up and update deals, people and activities.",
    url: "https://mcp.pipedrive.ai/mcp",
    signIn: "oauth",
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "Look up customers, payments and subscriptions.",
    url: "https://mcp.stripe.com",
    signIn: "oauth",
  },
  {
    id: "square",
    name: "Square",
    description: "Look up orders, customers and bookings.",
    url: "https://mcp.squareup.com/mcp",
    signIn: "oauth",
  },
  {
    id: "paypal",
    name: "PayPal",
    description: "Look up invoices, orders and transactions.",
    url: "https://mcp.paypal.com/mcp",
    signIn: "oauth",
  },
  {
    id: "asana",
    name: "Asana",
    description: "Find and create tasks.",
    url: "https://mcp.asana.com/v2/mcp",
    signIn: "oauth_app",
    setup: {
      instructions:
        "In Asana, open the developer console at app.asana.com/0/my-apps and create an MCP app. Add the redirect URL below, then copy its client ID and client secret here.",
      docsUrl: "https://developers.asana.com/docs/integrating-with-asanas-mcp-server",
    },
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Look up issues and errors.",
    url: "https://mcp.sentry.dev/mcp",
    signIn: "oauth",
  },
] as const satisfies readonly McpDirectoryEntry[];

export type McpDirectoryId = (typeof mcpDirectory)[number]["id"];
