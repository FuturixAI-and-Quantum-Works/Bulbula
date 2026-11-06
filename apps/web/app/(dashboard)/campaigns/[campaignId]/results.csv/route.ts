import { and, asc, eq, gt } from "drizzle-orm";
import { campaignBriefSchema, emptyCampaignBrief, type JsonValue } from "@voxai/core";
import { getDb, schema } from "@voxai/db";
import { z } from "zod";
import { csvCell } from "../../../../../lib/campaign-brief";
import { requireWorkspace } from "../../../../../lib/session";

/**
 * A campaign's results as a CSV: one row per contact, with the columns of their upload,
 * how their latest call went, and every field the campaign collected.
 *
 * Values are written raw (numbers as numbers, dates as `YYYY-MM-DD`, yes/no as `yes` and
 * `no`) rather than formatted for reading, because whoever downloads this is going to
 * sort, filter or import it. Streamed a page at a time by contact id, so a campaign of a
 * hundred thousand contacts is never held in memory at once.
 */

const PAGE = 1_000;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  const { campaignId } = await params;
  const { workspace } = await requireWorkspace(`/campaigns/${campaignId}`);
  const db = getDb();

  // Scoped to the workspace, which is the ownership check, as on the campaign's page.
  const campaigns = await db
    .select({
      name: schema.campaign.name,
      goal: schema.campaign.goal,
      fields: schema.campaign.collectFields,
      outcomes: schema.campaign.outcomes,
    })
    .from(schema.campaign)
    .where(and(eq(schema.campaign.id, campaignId), eq(schema.campaign.workspaceId, workspace.id)))
    .limit(1);
  const campaign = campaigns[0];
  if (campaign === undefined) return new Response("Not found", { status: 404 });

  const parsed = campaignBriefSchema.safeParse(campaign);
  const brief = parsed.success ? parsed.data : emptyCampaignBrief;
  const outcomes = new Map(brief.outcomes.map((outcome) => [outcome.key, outcome]));

  // The upload's own columns, from the first contact: every row of one upload has them.
  const first = await db
    .select({ variables: schema.campaignContact.variables })
    .from(schema.campaignContact)
    .where(eq(schema.campaignContact.campaignId, campaignId))
    .orderBy(asc(schema.campaignContact.id))
    .limit(1);
  const columns = Object.keys(first[0]?.variables ?? {});

  const header = [
    "phone",
    ...columns,
    "contact_state",
    "attempts",
    "call_status",
    "call_seconds",
    ...(brief.outcomes.length === 0 ? [] : ["outcome", "success"]),
    ...brief.fields.map((field) => field.key),
    "summary",
    "call_id",
  ];

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(`${header.map(csvCell).join(",")}\n`));

      let after: string | null = null;
      for (;;) {
        const page = await db
          .select({
            id: schema.campaignContact.id,
            toNumber: schema.campaignContact.toNumber,
            variables: schema.campaignContact.variables,
            state: schema.campaignContact.status,
            attempts: schema.campaignContact.attempts,
            callId: schema.call.id,
            callStatus: schema.call.status,
            callSeconds: schema.call.durationSec,
            outcome: schema.call.outcome,
            data: schema.call.extractedData,
            summary: schema.call.summary,
          })
          .from(schema.campaignContact)
          .leftJoin(
            schema.call,
            and(
              eq(schema.call.id, schema.campaignContact.lastCallId),
              eq(schema.call.workspaceId, workspace.id),
            ),
          )
          .where(
            and(
              eq(schema.campaignContact.campaignId, campaignId),
              after === null ? undefined : gt(schema.campaignContact.id, after),
            ),
          )
          .orderBy(asc(schema.campaignContact.id))
          .limit(PAGE);

        for (const row of page) {
          const outcome = row.outcome === null ? undefined : outcomes.get(row.outcome);
          const cells = [
            row.toNumber,
            ...columns.map((column) => row.variables[column] ?? ""),
            row.state,
            String(row.attempts),
            row.callStatus ?? "",
            row.callSeconds === null ? "" : String(row.callSeconds),
            ...(brief.outcomes.length === 0
              ? []
              : [
                  outcome?.label ?? "",
                  outcome === undefined ? "" : outcome.isSuccess ? "yes" : "no",
                ]),
            ...brief.fields.map((field) => rawValue(row.data?.[field.key])),
            row.summary ?? "",
            row.callId ?? "",
          ];
          controller.enqueue(encoder.encode(`${cells.map(csvCell).join(",")}\n`));
        }

        const last = page.at(-1);
        if (page.length < PAGE || last === undefined) break;
        after = last.id;
      }
      controller.close();
    },
  });

  const filename = `${campaign.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "campaign"}-results.csv`;
  return new Response(stream, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      // A campaign's results change as calls end; a cached copy would be a stale one.
      "cache-control": "no-store",
    },
  });
}

/** A collected value as a spreadsheet wants it: unformatted, and empty when missing. */
function rawValue(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return "";
  const answer = z.boolean().safeParse(value);
  if (answer.success) return answer.data ? "yes" : "no";
  const text = z.string().safeParse(value);
  return text.success ? text.data : JSON.stringify(value);
}
