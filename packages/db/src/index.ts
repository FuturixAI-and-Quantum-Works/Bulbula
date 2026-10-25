/**
 * Database access.
 *
 * Tables are exported as a namespace rather than flat, so a query reads
 * `schema.call` instead of importing a bare `call` that collides with a local
 * variable of the same name. In this domain that collision is guaranteed: every
 * function that touches a call wants to name something `call`.
 */

export * as schema from "./schema";
export { closeDb, getDb, type Database, type DatabaseExecutor } from "./client";
export { isUniqueViolation } from "./errors";

/**
 * The one job insert. Exported so a producer outside the worker can enqueue inside the
 * transaction that writes the rows the job is about.
 */
export { enqueueJob, type EnqueueJobOptions } from "./jobs";

/**
 * Queries shared by more than one runtime.
 *
 * Campaign progress lives here because the worker logs it and the dashboard shows
 * it, and two implementations would be two answers to "what is the connect rate" —
 * a figure in the UI that disagrees with the one in the logs is a figure nobody
 * trusts once someone compares them.
 */
export { readCampaignProgress, readCampaignProgressMany } from "./queries/campaign";

/**
 * Credential storage is exported from here rather than reachable as a deep import,
 * because it is the only sanctioned path to a provider secret. A caller that
 * queries `schema.providerCredential` directly gets ciphertext and no way to read
 * it, which is the intended dead end.
 */
export {
  copyCredentials,
  credentialHint,
  decryptCredential,
  deleteCredential,
  encryptCredential,
  getCredential,
  listCredentials,
  putCredential,
  recordCredentialVerification,
  secretsMatch,
  verifyCredentialReadable,
  type CredentialCopy,
  type CredentialFields,
  type CredentialSummary,
  type EncryptedCredential,
} from "./credentials";

/** Custom HTTP tools, whose secret header is encrypted like a credential. */
export {
  deleteTool,
  getToolSecretHeaders,
  listHttpTools,
  saveHttpTool,
  type HttpToolInput,
  type HttpToolSummary,
  type ToolSecret,
} from "./tools";

/** MCP servers, whose secret header or OAuth sign-in is encrypted like a credential. */
export {
  createMcpOAuthFlow,
  createMcpServer,
  deleteMcpServer,
  getMcpServerForSignIn,
  getMcpServersForCall,
  listMcpServers,
  recordMcpRefresh,
  replaceMcpOAuthGrant,
  takeMcpOAuthFlow,
  type McpOAuthClient,
  type McpOAuthFlow,
  type McpOAuthGrant,
  type McpOAuthTokens,
  type McpServerForCall,
  type McpServerSignIn,
  type McpServerSummary,
  type NewMcpServerAuth,
  type RefreshMcpOAuth,
} from "./mcp-servers";
