import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  chooseActivityUnit,
  fillActivityGaps,
  readCampaignActivity,
  type ActivityBucket,
} from "./campaign-activity";

/** Postgres type OIDs, as `pg.types.builtins` names them. */
const builtins = { INT4: 23, TEXT: 25 } as const;

type QueryConfig = {
  text: string;
  types: { getTypeParser: (oid: number, format: string) => (value: string) => string | number };
};

/**
 * A stand-in for the `pg` pool that records the SQL it was given and returns two
 * buckets, decoded the way `pg` would.
 */
const seen: string[] = [];
const fakePool = {
  query: async (config: QueryConfig) => {
    seen.push(config.text);
    const decode = (oid: number, value: string) => config.types.getTypeParser(oid, "text")(value);
    return {
      rows: [
        [
          decode(builtins.TEXT, "2026-10-12T09:00"),
          decode(builtins.INT4, "10"),
          decode(builtins.INT4, "4"),
        ],
        [
          decode(builtins.TEXT, "2026-10-12T12:00"),
          decode(builtins.INT4, "6"),
          decode(builtins.INT4, "1"),
        ],
      ],
    };
  },
};

// SAFETY: `getDb` reuses whatever pool sits on `globalThis.voxaiPool`.
const globalWithPool = globalThis as typeof globalThis & { voxaiPool: unknown };

describe("readCampaignActivity", () => {
  afterEach(() => {
    globalWithPool.voxaiPool = undefined;
    seen.length = 0;
  });

  it("returns local buckets with their counts, scoped to one workspace and campaign", async () => {
    globalWithPool.voxaiPool = fakePool;

    const buckets = await readCampaignActivity({
      workspaceId: "workspace",
      campaignId: "campaign",
      timezone: "Asia/Kolkata",
      unit: "hour",
      now: new Date("2026-10-12T13:00:00Z"),
    });

    assert.deepEqual(buckets, [
      { start: "2026-10-12T09:00", attempted: 10, answered: 4 },
      { start: "2026-10-12T12:00", attempted: 6, answered: 1 },
    ]);
    const sql = seen[0] ?? "";
    assert.match(sql, /"workspace_id" = \$/);
    assert.match(sql, /"batch_id" = \$/);
    assert.match(sql, /group by 1/);
  });
});

const bucket = (start: string, attempted: number): ActivityBucket => ({
  start,
  attempted,
  answered: 0,
});

describe("fillActivityGaps", () => {
  it("puts the quiet hours back between the busy ones", () => {
    const filled = fillActivityGaps(
      [bucket("2026-10-12T20:00", 5), bucket("2026-10-13T09:00", 7)],
      "hour",
    );

    assert.equal(filled.length, 14);
    assert.equal(filled[1]?.start, "2026-10-12T21:00");
    assert.equal(filled[1]?.attempted, 0);
    assert.equal(filled.at(-1)?.attempted, 7);
  });

  it("returns nothing for a campaign with no calls", () => {
    assert.deepEqual(fillActivityGaps([], "day"), []);
  });
});

describe("chooseActivityUnit", () => {
  const now = new Date("2026-10-14T00:00:00Z");

  it("uses hours for a young campaign and days for an old one", () => {
    assert.equal(chooseActivityUnit({ startedAt: new Date("2026-10-13T00:00:00Z"), now }), "hour");
    assert.equal(chooseActivityUnit({ startedAt: new Date("2026-10-01T00:00:00Z"), now }), "day");
    assert.equal(chooseActivityUnit({ startedAt: null, now }), "hour");
  });
});
