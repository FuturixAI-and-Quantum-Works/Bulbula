import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  getAttentionItems,
  getCallStats,
  getLiveCalls,
  getRecentCalls,
  getSetupSteps,
  isLiveCall,
} from "./overview";

/**
 * The Overview queries against a stand-in for the `pg` pool, the way
 * `agent-queries.test.ts` does it.
 *
 * Each canned row is encoded as Postgres sends it (text plus a type OID) and decoded
 * by the type parser drizzle passes in the query config. That is what turns a
 * `timestamptz` into a `Date`, so the tests exercise the same decoding a real query
 * goes through. Every query is also checked to carry the workspace id as a bound
 * parameter, because a missing tenant filter is the bug that matters here.
 */

const builtins = { INT4: 23, TEXT: 25, FLOAT8: 701, TIMESTAMPTZ: 1184 } as const;

type Cell = { oid: number; text: string | null };
type QueryConfig = {
  text: string;
  values?: readonly unknown[] | undefined;
  types: { getTypeParser: (oid: number, format: string) => (value: string) => string | number };
};

const WORKSPACE = "workspace-under-test";
const NOW = new Date("2026-10-14T12:00:00.000Z");

const text = (value: string): Cell => ({ oid: builtins.TEXT, text: value });
const int = (value: number): Cell => ({ oid: builtins.INT4, text: String(value) });
const float = (value: number | null): Cell => ({
  oid: builtins.FLOAT8,
  text: value === null ? null : String(value),
});
const at = (value: string): Cell => ({ oid: builtins.TIMESTAMPTZ, text: value });

// SAFETY: `getDb` reuses whatever pool sits on `globalThis.voxaiPool`, so putting the
// stand-in there routes every query through it without touching a real database.
const globalWithPool = globalThis as typeof globalThis & { voxaiPool: unknown };

/** Installs a pool that answers from `route` and records every statement it saw. */
function installPool(route: (sqlText: string) => Cell[][]): QueryConfig[] {
  const seen: QueryConfig[] = [];
  globalWithPool.voxaiPool = {
    // Drizzle's node-postgres session passes the bound values as the second argument.
    query: async (config: QueryConfig, values?: readonly unknown[]) => {
      seen.push({ ...config, values });
      return {
        rows: route(config.text).map((row) =>
          row.map((cell) =>
            cell.text === null ? null : config.types.getTypeParser(cell.oid, "text")(cell.text),
          ),
        ),
      };
    },
  };
  return seen;
}

function assertScopedToWorkspace(seen: readonly QueryConfig[]) {
  assert.ok(seen.length > 0, "ran at least one query");
  for (const query of seen) {
    assert.ok(
      query.values?.includes(WORKSPACE),
      `query is scoped to the workspace: ${query.text.slice(0, 80)}`,
    );
  }
}

afterEach(() => {
  globalWithPool.voxaiPool = undefined;
});

describe("getLiveCalls", () => {
  it("returns the calls with a running-since time and the total behind them", async () => {
    const seen = installPool(() => [
      [
        text("call-1"),
        text("in_progress"),
        text("outbound"),
        text("agent-1"),
        text("Sales"),
        text("+14155550142"),
        text("+14155550199"),
        at("2026-10-14 11:55:00+00"),
        at("2026-10-14 11:54:30+00"),
        int(3),
      ],
      [
        text("call-2"),
        text("ringing"),
        text("inbound"),
        text("agent-2"),
        text("Support"),
        text("+14155550177"),
        text("+14155550142"),
        { oid: builtins.TEXT, text: null },
        at("2026-10-14 11:59:00+00"),
        int(3),
      ],
    ]);

    const live = await getLiveCalls(WORKSPACE, NOW);

    assertScopedToWorkspace(seen);
    assert.equal(live.total, 3);
    assert.equal(live.calls.length, 2);
    assert.equal(live.calls[0]?.since.toISOString(), "2026-10-14T11:55:00.000Z");
    // A call that has not connected yet falls back to when it was created.
    assert.equal(live.calls[1]?.since.toISOString(), "2026-10-14T11:59:00.000Z");
    assert.equal(live.calls[1]?.status, "ringing");
  });

  it("is empty with a zero total when nothing is live", async () => {
    installPool(() => []);
    assert.deepEqual(await getLiveCalls(WORKSPACE, NOW), { calls: [], total: 0 });
  });
});

describe("getRecentCalls", () => {
  // id, status, direction, agentId, agentName, fromNumber, toNumber, durationSec, summary,
  // createdAt
  const row = (id: string, status: string, createdAt: string, durationSec = 0): Cell[] => [
    text(id),
    text(status),
    text("inbound"),
    text("agent-1"),
    text("Sales"),
    text("+14155550177"),
    text("+14155550142"),
    int(durationSec),
    { oid: builtins.TEXT, text: null },
    at(createdAt),
  ];

  it("scopes to the workspace and keeps a call that is genuinely live as live", async () => {
    const seen = installPool(() => [
      row("call-live", "in_progress", "2026-10-14 11:50:00+00"),
      row("call-done", "completed", "2026-10-14 11:00:00+00", 95),
    ]);

    const calls = await getRecentCalls(WORKSPACE, NOW);

    assertScopedToWorkspace(seen);
    assert.deepEqual(
      calls.map((call) => [call.id, call.status]),
      [
        ["call-live", "in_progress"],
        ["call-done", "completed"],
      ],
    );
    assert.equal(calls[1]?.durationSec, 95);
  });

  it("does not report a call stuck in progress for two months as live", async () => {
    installPool(() => [
      row("call-stuck", "in_progress", "2026-08-14 12:00:00+00"),
      row("call-ringing", "ringing", "2026-08-14 12:00:00+00"),
    ]);

    const calls = await getRecentCalls(WORKSPACE, NOW);

    assert.deepEqual(
      calls.map((call) => call.status),
      ["disconnected", "no_answer"],
    );
  });
});

describe("getCallStats", () => {
  it("turns hourly rows and window medians into the four figures", async () => {
    const seen = installPool((sqlText) =>
      sqlText.includes("group by")
        ? [
            [int(0), int(10), int(8), int(6), int(600), float(850.4)],
            [int(30), int(10), int(10), int(4), int(200), float(null)],
          ]
        : [[float(900.2), float(1000)]],
    );

    const stats = await getCallStats(WORKSPACE, NOW);

    assertScopedToWorkspace(seen);
    assert.equal(stats.calls.value, 10);
    assert.equal(stats.calls.previous, 10);
    assert.equal(stats.answerRate.value, 0.75);
    assert.equal(stats.answerRate.previous, 0.4);
    assert.equal(stats.averageDurationSec.value, 100);
    assert.equal(stats.p50LatencyMs.value, 900);
    assert.equal(stats.p50LatencyMs.previous, 1000);
    assert.deepEqual(stats.p50LatencyMs.series, [850]);
  });

  it("reports no figures, rather than zeros, for an empty workspace", async () => {
    installPool((sqlText) => (sqlText.includes("group by") ? [] : [[float(null), float(null)]]));

    const stats = await getCallStats(WORKSPACE, NOW);

    assert.equal(stats.calls.value, 0);
    assert.equal(stats.answerRate.value, null);
    assert.equal(stats.p50LatencyMs.value, null);
  });
});

describe("getAttentionItems", () => {
  it("combines a failing provider, grouped failed calls and an unrouted number", async () => {
    const seen = installPool((sqlText) => {
      if (sqlText.includes(`from "provider_credential"`)) {
        // provider, kind, displayHint, verifiedAt, lastErrorMessage, updatedAt
        return [
          [
            text("openai"),
            text("llm"),
            { oid: builtins.TEXT, text: null },
            { oid: builtins.TEXT, text: null },
            text("Incorrect API key provided"),
            at("2026-10-14 09:00:00+00"),
          ],
          [
            text("twilio"),
            text("telephony"),
            text("••••a91f"),
            at("2026-10-14 08:00:00+00"),
            { oid: builtins.TEXT, text: null },
            at("2026-10-14 08:00:00+00"),
          ],
        ];
      }
      if (sqlText.includes(`from "phone_number"`)) {
        // id, e164, provider, voiceEnabled, inboundAgentId, agentName, currentVersion, archivedAt
        return [
          [
            text("num-1"),
            text("+14155550142"),
            text("twilio"),
            text("t"),
            { oid: builtins.TEXT, text: null },
            { oid: builtins.TEXT, text: null },
            { oid: builtins.TEXT, text: null },
            { oid: builtins.TEXT, text: null },
          ],
        ];
      }
      if (sqlText.includes(`from "call"`)) {
        // id, agentId, agentName, status, hangupReason, errorMessage, createdAt
        const row = (id: string) => [
          text(id),
          text("agent-1"),
          text("Sales"),
          text("failed"),
          text("provider_failure"),
          text("Incorrect API key provided"),
          at("2026-10-14 10:00:00+00"),
        ];
        return [row("call-new"), row("call-old")];
      }
      return [];
    });

    const items = await getAttentionItems(WORKSPACE, NOW);

    assertScopedToWorkspace(seen);
    assert.deepEqual(
      items.map((item) => [item.kind, item.href]),
      [
        ["provider", "/settings/providers"],
        ["failed_calls", "/calls/call-new"],
        ["number", "/numbers"],
      ],
    );
    assert.equal(items[0]?.title, "OpenAI failed verification");
    assert.equal(items[1]?.title, "Sales: 2 calls failed");
  });
});

describe("getSetupSteps", () => {
  it("reads every step as open for a workspace with nothing in it", async () => {
    const seen = installPool(() => []);

    const steps = await getSetupSteps(WORKSPACE);

    assertScopedToWorkspace(seen);
    assert.deepEqual(
      steps.map((step) => step.isDone),
      [false, false, false, false],
    );
  });

  it("does not count a provider whose last check failed as connected", async () => {
    installPool((sqlText) =>
      sqlText.includes(`from "provider_credential"`)
        ? [
            ["openai", "llm"]
              .map(text)
              .concat([
                { oid: builtins.TEXT, text: null },
                { oid: builtins.TEXT, text: null },
                text("401"),
                at("2026-10-14 09:00:00+00"),
              ]),
          ]
        : [],
    );

    const steps = await getSetupSteps(WORKSPACE);

    assert.equal(steps[0]?.isDone, false);
    assert.match(steps[0]?.detail ?? "", /a model/);
  });

  it("reads agents, numbers and calls from the workspace's rows", async () => {
    installPool((sqlText) => {
      if (sqlText.includes(`from "agent"`)) return [[text("agent-1")]];
      if (sqlText.includes(`from "phone_number"`)) return [[text("num-1")]];
      if (sqlText.includes(`from "call"`)) return [[text("call-1")]];
      return [];
    });

    const steps = await getSetupSteps(WORKSPACE);

    assert.deepEqual(
      steps.map((step) => step.isDone),
      [false, true, true, true],
    );
    assert.equal(steps[3]?.href, "/agents/agent-1");
  });
});

describe("isLiveCall", () => {
  const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

  it("is live while ringing or connected and young enough", () => {
    assert.equal(isLiveCall({ status: "in_progress", createdAt: hoursAgo(1) }, NOW), true);
    assert.equal(isLiveCall({ status: "ringing", createdAt: hoursAgo(0) }, NOW), true);
  });

  it("is not live once it is older than the ceiling, whatever its row says", () => {
    assert.equal(isLiveCall({ status: "in_progress", createdAt: hoursAgo(7) }, NOW), false);
  });

  it("is not live once it has ended", () => {
    assert.equal(isLiveCall({ status: "completed", createdAt: hoursAgo(0) }, NOW), false);
  });
});
