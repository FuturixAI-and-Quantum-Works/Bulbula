import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { listAgents } from "./agent-queries";

/**
 * `listAgents` against a stand-in for the `pg` pool.
 *
 * The stand-in returns each column as Postgres sends it, as text with a type OID,
 * and decodes it with the type parser drizzle passes in the query config, which is
 * exactly what `pg` does. That matters because drizzle's node-postgres session
 * overrides the `timestamptz` parser to hand back the raw string, and only a
 * column's own decoder turns it into a `Date`. A raw `sql` aggregate has no column,
 * so without `mapWith` the list received a string and `/agents` crashed rendering it.
 */

/** Postgres type OIDs, as `pg.types.builtins` names them. */
const builtins = { INT4: 23, TEXT: 25, TIMESTAMPTZ: 1184 } as const;

type Cell = { oid: number; text: string | null };
type QueryConfig = {
  text: string;
  types: { getTypeParser: (oid: number, format: string) => (value: string) => string | number };
};

const AGENT_ID = "agent-with-calls";
const IDLE_AGENT_ID = "agent-without-calls";
const LAST_CALL = "2026-10-12 09:30:00+00";
const NOW = new Date("2026-10-12T12:00:00Z");

const text = (value: string): Cell => ({ oid: builtins.TEXT, text: value });
const timestamptz = (value: string): Cell => ({ oid: builtins.TIMESTAMPTZ, text: value });
const nothing: Cell = { oid: builtins.TEXT, text: null };

function rowsFor(sqlText: string): Cell[][] {
  if (sqlText.includes(`from "agent"`)) {
    return [AGENT_ID, IDLE_AGENT_ID].map((id) => [
      text(id),
      text(id),
      nothing,
      { oid: builtins.INT4, text: "1" },
      timestamptz("2026-10-01 00:00:00+00"),
    ]);
  }
  if (sqlText.includes(`from "call"`) && sqlText.includes("to_char")) {
    // Two of the three calls fell on the day before `NOW`, one on the day itself. The
    // last column is the seconds talked: 150 and 90 sum to four minutes. The query's
    // window opens at noon seven days back, so it also returns that morning's calls, on
    // an eighth day the list does not draw and must not count.
    return [
      [
        text(AGENT_ID),
        text("2026-10-05"),
        { oid: builtins.INT4, text: "1" },
        { oid: builtins.INT4, text: "600" },
      ],
      [
        text(AGENT_ID),
        text("2026-10-11"),
        { oid: builtins.INT4, text: "2" },
        { oid: builtins.INT4, text: "150" },
      ],
      [
        text(AGENT_ID),
        text("2026-10-12"),
        { oid: builtins.INT4, text: "1" },
        { oid: builtins.INT4, text: "90" },
      ],
    ];
  }
  if (sqlText.includes(`from "call"`)) {
    // The last column counts the calls ringing or connected now.
    return [
      [
        text(AGENT_ID),
        { oid: builtins.INT4, text: "3" },
        timestamptz(LAST_CALL),
        { oid: builtins.INT4, text: "1" },
      ],
    ];
  }
  return [];
}

const fakePool = {
  query: async (config: QueryConfig) => ({
    rows: rowsFor(config.text).map((row) =>
      row.map((cell) =>
        cell.text === null ? null : config.types.getTypeParser(cell.oid, "text")(cell.text),
      ),
    ),
  }),
};

// SAFETY: `getDb` reuses whatever pool sits on `globalThis.voxaiPool`, so putting the
// stand-in there routes every query through it without touching a real database.
const globalWithPool = globalThis as typeof globalThis & { voxaiPool: unknown };

describe("listAgents", () => {
  afterEach(() => {
    globalWithPool.voxaiPool = undefined;
  });

  it("returns the last call time as a Date", async () => {
    globalWithPool.voxaiPool = fakePool;

    const rows = await listAgents("workspace");
    const withCalls = rows.find((row) => row.id === AGENT_ID);
    const idle = rows.find((row) => row.id === IDLE_AGENT_ID);

    assert.ok(withCalls?.lastCallAt instanceof Date, "lastCallAt is a Date");
    assert.equal(withCalls.lastCallAt.toISOString(), "2026-10-12T09:30:00.000Z");
    assert.equal(withCalls.callCount, 3);
    assert.equal(idle?.lastCallAt, null);
    assert.equal(idle?.callCount, 0);
  });

  it("buckets the last seven days oldest first, with zeros for quiet days", async () => {
    globalWithPool.voxaiPool = fakePool;

    const rows = await listAgents("workspace", { now: NOW });
    const withCalls = rows.find((row) => row.id === AGENT_ID);
    const idle = rows.find((row) => row.id === IDLE_AGENT_ID);

    assert.deepEqual(withCalls?.dailyCalls, [0, 0, 0, 0, 0, 2, 1]);
    assert.deepEqual(idle?.dailyCalls, [0, 0, 0, 0, 0, 0, 0]);
  });

  it("totals the minutes talked over the seven drawn days and flags an agent that is on a call", async () => {
    globalWithPool.voxaiPool = fakePool;

    const rows = await listAgents("workspace", { now: NOW });
    const withCalls = rows.find((row) => row.id === AGENT_ID);
    const idle = rows.find((row) => row.id === IDLE_AGENT_ID);

    assert.equal(withCalls?.minutesLast7Days, 4);
    assert.equal(withCalls?.isOnCall, true);
    assert.equal(idle?.minutesLast7Days, 0);
    assert.equal(idle?.isOnCall, false);
  });

  it("reports a draft as having no saved version and no numbers", async () => {
    globalWithPool.voxaiPool = fakePool;

    const [row] = await listAgents("workspace", { now: NOW });

    assert.equal(row?.saved, null);
    assert.deepEqual(row?.phoneNumbers, []);
  });
});
