import { and, eq, sql } from "drizzle-orm";
import {
  callUsageSchema,
  costOfCall,
  providerRateSchema,
  rateKinds,
  type CallCost,
  type ProviderRate,
} from "@voxai/core";
import { schema, type DatabaseExecutor } from "@voxai/db";

/**
 * Pricing calls at the workspace's own rates.
 *
 * The engine records what each call used; `costOfCall` in `@voxai/core` multiplies it by
 * the rates stored for the workspace. Nothing here knows a provider's price list, because
 * a self-hosted platform sees nobody's bill.
 */

export async function loadRates(
  db: DatabaseExecutor,
  workspaceId: string,
): Promise<readonly ProviderRate[]> {
  const rows = await db
    .select({
      provider: schema.providerRate.provider,
      kind: schema.providerRate.kind,
      amount: schema.providerRate.amount,
    })
    .from(schema.providerRate)
    .where(eq(schema.providerRate.workspaceId, workspaceId));
  // Parsed, so a row with a kind this release does not know is left out rather than
  // priced as something else.
  return rows.flatMap((row) => {
    const parsed = providerRateSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The sum of one usage figure across a group of calls, zero when none recorded it. */
function usageSum(key: string) {
  return sql<number>`coalesce(sum((${schema.call.usage}->>${key})::double precision), 0)`;
}

/**
 * The cost of every call a campaign placed, retries included.
 *
 * Usage is summed inside Postgres per combination of providers, since an agent edited
 * mid-campaign may have changed one, and each sum is priced at that combination's rates.
 * Null when no call has recorded usage yet.
 */
export async function campaignCost(
  db: DatabaseExecutor,
  params: {
    readonly workspaceId: string;
    readonly campaignId: string;
    readonly rates: readonly ProviderRate[];
  },
): Promise<(CallCost & { readonly calls: number }) | null> {
  const groups = await db
    .select({
      providers: sql<unknown>`${schema.call.usage}->'providers'`,
      sttSeconds: usageSum("sttSeconds"),
      llmInputTokens: usageSum("llmInputTokens"),
      llmOutputTokens: usageSum("llmOutputTokens"),
      ttsCharacters: usageSum("ttsCharacters"),
      telephonySeconds: usageSum("telephonySeconds"),
      calls: sql<number>`count(*)::int`,
    })
    .from(schema.call)
    .where(
      and(
        eq(schema.call.workspaceId, params.workspaceId),
        eq(schema.call.batchId, params.campaignId),
        sql`${schema.call.usage} is not null`,
      ),
    )
    .groupBy(sql`${schema.call.usage}->'providers'`);

  if (groups.length === 0) return null;

  let total = 0;
  let isComplete = true;
  let calls = 0;
  const lines = rateKinds.map((kind) => ({ kind, provider: undefined, quantity: 0, cost: 0 }));
  for (const group of groups) {
    const usage = callUsageSchema.safeParse({
      ...group,
      llmInputTokens: Math.round(Number(group.llmInputTokens)),
      llmOutputTokens: Math.round(Number(group.llmOutputTokens)),
      ttsCharacters: Math.round(Number(group.ttsCharacters)),
    });
    if (!usage.success) continue;
    const cost = costOfCall(usage.data, params.rates);
    total += cost.total;
    isComplete &&= cost.isComplete;
    calls += Number(group.calls);
    cost.lines.forEach((line, index) => {
      const sum = lines[index];
      if (sum === undefined) return;
      sum.quantity += line.quantity;
      sum.cost += line.cost ?? 0;
    });
  }
  return { lines, total, isComplete, calls };
}

/**
 * An amount of money for reading. Small amounts keep more decimals, since a call costing
 * ₹0.42 rounded to ₹0 says nothing.
 */
export function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: amount !== 0 && Math.abs(amount) < 1 ? 4 : 2,
  }).format(amount);
}
