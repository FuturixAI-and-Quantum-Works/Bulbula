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
