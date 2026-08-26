/**
 * Database access.
 *
 * Tables are exported as a namespace rather than flat, so a query reads
 * `schema.call` instead of importing a bare `call` that collides with a local
 * variable of the same name. In this domain that collision is guaranteed: every
 * function that touches a call wants to name something `call`.
 */

export * as schema from "./schema";
export { closeDb, getDb, type Database } from "./client";

/**
 * Credential storage is exported from here rather than reachable as a deep import,
 * because it is the only sanctioned path to a provider secret. A caller that
 * queries `schema.providerCredential` directly gets ciphertext and no way to read
 * it, which is the intended dead end.
 */
export {
  credentialHint,
  decryptCredential,
  encryptCredential,
  getCredential,
  putCredential,
  secretsMatch,
  verifyCredentialReadable,
  type CredentialFields,
  type EncryptedCredential,
} from "./credentials";
