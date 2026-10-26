/**
 * Every table in one place, which is what Drizzle's relational queries need.
 *
 * `auth.ts` holds Better Auth's own tables. They are hand-written rather than
 * CLI-generated, because the CLI forks the dependency graph — see the note at the
 * top of that file, including how to re-derive it from the library itself if the
 * plugin list changes.
 */

export * from "./auth";
export * from "./workspace";
export * from "./agent";
export * from "./call";
export * from "./telephony";
export * from "./campaign";
export * from "./audience";
export * from "./knowledge-base";
export * from "./usage";
export * from "./job";
export * from "./mcp";
