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
 * - `api_key`: the server takes a key in a header. `key` says which header and how the key
 *   is written in it, so the person pastes only the key; `setup` says where to make one.
 * - `none`: the server is open, as a Shopify store's catalogue is.
 *
 * Where the server lives also varies. Most have one URL for everyone. One on the
 * workspace's own subdomain has `{account}` in its URL, filled in from the `account` field.
 * One whose URL each workspace generates, often with its key inside, has `pastedUrl`
 * instead of a URL, and the person pastes theirs.
 *
 * Servers that only approved clients may use (Slack, Google Workspace while in preview)
 * are left out: listing them would offer a button that fails. So is any sign-in that is
 * closed to us where a key works instead: Intercom and Zapier are listed with their keys.
 * Zendesk's server answers but is undocumented, so it waits.
 */

export type McpDirectoryCategory =
  "crm" | "support" | "scheduling" | "payments" | "commerce" | "work" | "automation" | "data";

/** The categories in the order the list shows them, with their headings. */
export const mcpDirectoryCategories = [
  { id: "crm", label: "CRM" },
  { id: "support", label: "Support" },
  { id: "scheduling", label: "Scheduling" },
  { id: "payments", label: "Payments" },
  { id: "commerce", label: "Shops" },
  { id: "work", label: "Projects and notes" },
  { id: "automation", label: "Automation" },
  { id: "data", label: "Places and data" },
] as const satisfies readonly { readonly id: McpDirectoryCategory; readonly label: string }[];

export type McpDirectoryEntry = {
  readonly id: string;
  readonly name: string;
  readonly category: McpDirectoryCategory;
  /** What an agent can do with it, in a few words. */
  readonly description: string;
  /** The server's URL, with `{account}` where the workspace's own subdomain goes. */
  readonly url?: string;
  /** For a URL with `{account}` in it: what that part is called and where to find it. */
  readonly account?: {
    readonly label: string;
    readonly placeholder: string;
    readonly hint: string;
  };
  /** For a server without a fixed URL: what the person pastes, and where they copy it. */
  readonly pastedUrl?: { readonly label: string; readonly hint: string };
  readonly signIn: "oauth" | "oauth_app" | "api_key" | "none";
  /** For `api_key`: the header the key goes in, and whether it follows `Bearer `. */
  readonly key?: {
    readonly label: string;
    readonly header: string;
    readonly scheme: "bearer" | "raw";
  };
  /** Where the app, key or URL is made, as words and a link. */
  readonly setup?: { readonly instructions: string; readonly docsUrl: string };
  /** Something a workspace should know before connecting, such as an admin step. */
  readonly note?: string;
};

export const mcpDirectory = [
  {
    id: "hubspot",
    name: "HubSpot",
    category: "crm",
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
    id: "salesforce",
    name: "Salesforce",
    category: "crm",
    description: "Look up and update the caller's account, contacts and cases.",
    url: "https://api.salesforce.com/platform/mcp/v1/platform/sobject-all",
    signIn: "oauth_app",
    setup: {
      instructions:
        "In Salesforce Setup, open External Client App Manager and create an app with OAuth on, the redirect URL below, the mcp_api and refresh_token scopes, PKCE required, and JWT-based access tokens for named users. Then copy its consumer key and secret here. A new app can take up to 30 minutes to start working.",
      docsUrl:
        "https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/create-external-client-app.html",
    },
    note: "A Salesforce admin must first activate the sobject-all server under Setup, API Catalog, MCP Servers.",
  },
  {
    id: "zoho",
    name: "Zoho",
    category: "crm",
    description: "Look up and update CRM leads, Desk tickets and Books invoices.",
    pastedUrl: {
      label: "Zoho MCP server URL",
      hint: "Copied from the Connect tab of your server in the Zoho MCP console.",
    },
    signIn: "none",
    setup: {
      instructions:
        "In the Zoho MCP console for your region (mcp.zoho.in for India), create a server, add the CRM, Desk or Books tools agents may use, and choose Authorize via Connection. Then copy the URL from its Connect tab.",
      docsUrl: "https://www.zoho.com/in/books/help/mcp/zoho-books-mcp.html",
    },
    note: "The URL carries its own key, so anyone with it can use those tools. Regenerate it in the Zoho MCP console if it leaks.",
  },
  {
    id: "attio",
    name: "Attio",
    category: "crm",
    description: "Look up and update people, companies and deals.",
    url: "https://mcp.attio.com/mcp",
    signIn: "oauth",
  },
  {
    id: "close",
    name: "Close",
    category: "crm",
    description: "Look up leads and log calls in your CRM.",
    url: "https://mcp.close.com/mcp",
    signIn: "oauth",
  },
  {
    id: "pipedrive",
    name: "Pipedrive",
    category: "crm",
    description: "Look up and update deals, people and activities.",
    url: "https://mcp.pipedrive.ai/mcp",
    signIn: "oauth",
  },
  {
    id: "freshdesk",
    name: "Freshdesk",
    category: "support",
    description: "Create, look up and update tickets and contacts.",
    url: "https://{account}.freshdesk.com/mcp",
    account: {
      label: "Freshdesk subdomain",
      placeholder: "acme",
      hint: "The part before .freshdesk.com in your helpdesk's address.",
    },
    signIn: "api_key",
    key: { label: "Freshdesk API key", header: "Authorization", scheme: "raw" },
    setup: {
      instructions:
        "In Freshdesk, click your profile picture, open Profile settings, and choose View API key. The key's owner needs an admin or agent role.",
      docsUrl: "https://support.freshdesk.com/support/solutions/articles/50000012670",
    },
  },
  {
    id: "freshservice",
    name: "Freshservice",
    category: "support",
    description: "Raise and check IT service tickets for the caller.",
    url: "https://{account}.freshservice.com/mcp",
    account: {
      label: "Freshservice subdomain",
      placeholder: "acme",
      hint: "The part before .freshservice.com in your service desk's address.",
    },
    signIn: "api_key",
    key: { label: "Freshservice API key", header: "Authorization", scheme: "raw" },
    setup: {
      instructions:
        "In Freshservice, click your profile picture, open Profile settings, and copy your API key. An admin chooses which tools are on under Admin, MCP.",
      docsUrl: "https://support.freshservice.com/support/solutions/articles/50000012678",
    },
  },
  {
    id: "intercom",
    name: "Intercom",
    category: "support",
    description: "Look up the caller's past conversations and add notes.",
    url: "https://mcp.intercom.com/mcp",
    signIn: "api_key",
    key: { label: "Access token", header: "Authorization", scheme: "bearer" },
    setup: {
      instructions:
        "In Intercom's Developer Hub, create an app and copy its access token from the Authentication page.",
      docsUrl: "https://developers.intercom.com/docs/guides/mcp",
    },
    note: "For a workspace hosted in Europe, use Another server, by URL, with https://mcp.eu.intercom.com/mcp. Australian workspaces are not supported.",
  },
  {
    id: "help-scout",
    name: "Help Scout",
    category: "support",
    description: "Look up the caller's past support conversations.",
    url: "https://mcp.helpscout.net/mcp",
    signIn: "oauth",
    note: "Help Scout's server only reads: an agent can look conversations up but not reply or add notes.",
  },
  {
    id: "gorgias",
    name: "Gorgias",
    category: "support",
    description: "Look up the caller's orders and support tickets.",
    url: "https://mcp.gorgias.com/mcp",
    signIn: "oauth",
  },
  {
    id: "front",
    name: "Front",
    category: "support",
    description: "Find the caller's email threads and draft replies.",
    url: "https://mcp.frontapp.com/mcp",
    signIn: "oauth_app",
    setup: {
      instructions:
        "In Front, open Settings, Company, Developer, and create an app. On its Features tab add OAuth, allow only MCP Server, and add the redirect URL below. Then copy its client ID and client secret here.",
      docsUrl: "https://dev.frontapp.com/docs/mcp-server",
    },
  },
  {
    id: "cal-com",
    name: "Cal.com",
    category: "scheduling",
    description: "Check free times, and book, move or cancel bookings.",
    url: "https://mcp.cal.com/mcp",
    signIn: "oauth",
  },
  {
    id: "calendly",
    name: "Calendly",
    category: "scheduling",
    description: "Find open times and book the caller in.",
    url: "https://mcp.calendly.com",
    signIn: "oauth",
  },
  {
    id: "razorpay",
    name: "Razorpay",
    category: "payments",
    description: "Look up payments, orders, refunds and payment links.",
    url: "https://mcp.razorpay.com/mcp",
    signIn: "oauth",
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "payments",
    description: "Look up customers, payments and subscriptions.",
    url: "https://mcp.stripe.com",
    signIn: "oauth",
  },
  {
    id: "paypal",
    name: "PayPal",
    category: "payments",
    description: "Look up invoices, orders and transactions.",
    url: "https://mcp.paypal.com/mcp",
    signIn: "oauth",
  },
  {
    id: "shopify",
    name: "Shopify",
    category: "commerce",
    description: "Search products, answer store policy questions and build carts.",
    url: "https://{account}.myshopify.com/api/ucp/mcp",
    account: {
      label: "Store name",
      placeholder: "acme",
      hint: "The part before .myshopify.com. Shopify admin shows it under Settings, then Domains.",
    },
    signIn: "none",
  },
  {
    id: "square",
    name: "Square",
    category: "commerce",
    description: "Look up orders, customers and bookings.",
    url: "https://mcp.squareup.com/mcp",
    signIn: "oauth",
  },
  {
    id: "notion",
    name: "Notion",
    category: "work",
    description: "Search and read pages, and add notes from a call.",
    url: "https://mcp.notion.com/mcp",
    signIn: "oauth",
  },
  {
    id: "linear",
    name: "Linear",
    category: "work",
    description: "Find and create issues.",
    url: "https://mcp.linear.app/mcp",
    signIn: "oauth",
  },
  {
    id: "atlassian",
    name: "Jira and Confluence",
    category: "work",
    description: "Find and create Jira issues, and search Confluence.",
    url: "https://mcp.atlassian.com/v2/mcp",
    signIn: "oauth",
    note: "An Atlassian admin must first add this site's domain to the organisation's allowed MCP domains.",
  },
  {
    id: "monday",
    name: "monday.com",
    category: "work",
    description: "Read and update boards and items.",
    url: "https://mcp.monday.com/mcp",
    signIn: "oauth",
  },
  {
    id: "asana",
    name: "Asana",
    category: "work",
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
    id: "airtable",
    name: "Airtable",
    category: "work",
    description: "Look up and add records in your bases.",
    url: "https://mcp.airtable.com/mcp",
    signIn: "oauth",
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "work",
    description: "Look up issues and errors.",
    url: "https://mcp.sentry.dev/mcp",
    signIn: "oauth",
  },
  {
    id: "github",
    name: "GitHub",
    category: "work",
    description: "Check issue and release status, and file bug reports.",
    url: "https://api.githubcopilot.com/mcp/",
    signIn: "api_key",
    key: { label: "Personal access token", header: "Authorization", scheme: "bearer" },
    setup: {
      instructions:
        "On GitHub, open Settings, Developer settings, Personal access tokens, and create a fine-grained token for the repositories agents may use.",
      docsUrl: "https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md",
    },
  },
  {
    id: "zapier",
    name: "Zapier",
    category: "automation",
    description: "Run the Zapier actions you pick, across thousands of apps.",
    url: "https://mcp.zapier.com/api/v1/connect",
    signIn: "api_key",
    key: { label: "Connection token", header: "Authorization", scheme: "bearer" },
    setup: {
      instructions:
        "At mcp.zapier.com, create a server and add the actions agents may take. Then open its Connect tab and generate a token.",
      docsUrl: "https://docs.zapier.com/mcp/get-started/authentication",
    },
  },
  {
    id: "make",
    name: "Make",
    category: "automation",
    description: "Run your Make scenarios, such as logging a lead.",
    url: "https://mcp.make.com",
    signIn: "oauth",
    note: "Only scenarios set to run on demand appear as tools.",
  },
  {
    id: "n8n",
    name: "n8n",
    category: "automation",
    description: "Run the n8n workflows you choose.",
    pastedUrl: {
      label: "n8n MCP server URL",
      hint: "Ends in /mcp-server/http. n8n shows it under Settings, then Instance-level MCP.",
    },
    signIn: "api_key",
    key: { label: "Access token", header: "Authorization", scheme: "bearer" },
    setup: {
      instructions:
        "In n8n, open Settings, then Instance-level MCP, turn on MCP access, and mark the workflows agents may run. Under Connect a client, copy the server URL, and create a token on the API key tab.",
      docsUrl: "https://docs.n8n.io/connect/connect-to-n8n-mcp-server",
    },
  },
  {
    id: "pipedream",
    name: "Pipedream",
    category: "automation",
    description: "Act in the apps you connect when signing in, from over 2,000.",
    url: "https://mcp.pipedream.net/v2",
    signIn: "oauth",
  },
  {
    id: "composio",
    name: "Composio",
    category: "automation",
    description: "Act in the apps you have connected to Composio.",
    url: "https://connect.composio.dev/mcp",
    signIn: "oauth",
  },
  {
    id: "google-maps",
    name: "Google Maps",
    category: "data",
    description: "Find nearby places and estimate travel times.",
    url: "https://mapstools.googleapis.com/mcp",
    signIn: "api_key",
    key: { label: "Google Maps API key", header: "X-Goog-Api-Key", scheme: "raw" },
    setup: {
      instructions:
        "In Google Cloud Console, on a project with billing, enable the Maps Grounding Lite API. Then create a key under APIs and Services, Credentials, and restrict it to that API.",
      docsUrl: "https://developers.google.com/maps/ai/grounding-lite",
    },
  },
] as const satisfies readonly McpDirectoryEntry[];

export type McpDirectoryId = (typeof mcpDirectory)[number]["id"];

/** A subdomain as a person might type it: `acme`, `acme.myshopify.com` or a full URL. */
const subdomainPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The URL to connect to for a directory entry, given what the person typed.
 *
 * `typed` is the account subdomain for an entry with `{account}` in its URL, and the
 * pasted URL for one without a URL. Null when the typed part is not usable, so the form
 * can say so before connecting.
 */
export function directoryServerUrl(entry: McpDirectoryEntry, typed: string): string | null {
  if (entry.url === undefined) {
    const pasted = typed.trim();
    return pasted === "" ? null : pasted;
  }
  if (!entry.url.includes("{account}")) return entry.url;
  // Only the first label of whatever was pasted, so `https://acme.myshopify.com/` works too.
  const subdomain =
    typed
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .split(/[./]/)[0] ?? "";
  return subdomainPattern.test(subdomain) ? entry.url.replace("{account}", subdomain) : null;
}

/** The header value a pasted key is sent as, with `Bearer ` added where the server wants it. */
export function directoryKeyValue(
  key: NonNullable<McpDirectoryEntry["key"]>,
  pasted: string,
): string {
  const value = pasted.trim();
  if (key.scheme === "raw") return value;
  return /^bearer\s/i.test(value) ? value : `Bearer ${value}`;
}
