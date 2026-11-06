import {
  appError,
  campaignBriefSchema,
  err,
  ok,
  parseAnalysisReply,
  type AgentConfig,
  type AppError,
  type CallAnalysis,
  type CampaignBrief,
  type CollectField,
  type JobPayload,
  type Result,
} from "@voxai/core";
import { getDb, schema, type CredentialFields } from "@voxai/db";
import type { LlmAdapter, LlmMessage } from "@voxai/providers";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Logger } from "../observability/logger";
import type { DeliveredJob, JobOutcome } from "../queue/types";

/**
 * Reading a finished campaign call back against the campaign's brief.
 *
 * The campaign says what to find out and how a call can end; this asks the agent's own
 * model to fill that in from the transcript, checks every value against its field (see
 * `parseAnalysisReply`), and stores the result on the call: `extracted_data`, `outcome`
 * and `summary`. The campaign's results table and its CSV are read from those columns.
 *
 * ## Why the agent's own model
 *
 * It is the one the workspace already chose and connected, so there is no second key to
 * set up and no second provider seeing the calls. It is asked for JSON with a low
 * temperature and a larger token ceiling than a spoken reply needs.
 *
 * ## Exactly once, near enough
 *
 * The engine enqueues this when a campaign call ends and the scheduler re-enqueues any
 * call still owed, both under `callAnalyzeKey`. `analyzed_at` is what marks it done, and
 * the write is conditional on it still being null, so a duplicate delivery changes
 * nothing. A call that cannot be analysed at all (no key, a model that never returns JSON
 * on its last attempt) is still marked, with no data, so the reconciler stops asking.
 */

/** How long one analysis may take. A transcript is short; a model that takes longer is stuck. */
const ANALYSIS_TIMEOUT_MS = 90_000;

/** Enough for the JSON of thirty fields and a summary, which a spoken reply's ceiling is not. */
const ANALYSIS_MAX_TOKENS = 2_000;

/** One line of the transcript, as the analysis reads it. */
export type TranscriptLine = { readonly role: string; readonly text: string };

export type CallAnalyzeDependencies = {
  readonly logger: Logger;
  readonly llmFor: (providerId: string) => LlmAdapter | undefined;
  readonly credentialFor: (params: {
    readonly workspaceId: string;
    readonly provider: string;
  }) => Promise<Result<CredentialFields>>;
  readonly now: () => Date;
};

export function createCallAnalyzeHandler(
  dependencies: CallAnalyzeDependencies,
): (delivered: DeliveredJob) => Promise<JobOutcome> {
  return async function analyzeCall(delivered: DeliveredJob): Promise<JobOutcome> {
    if (delivered.job.kind !== "call.analyze") {
      return { status: "dead_letter", reason: "wrong job kind routed to call analysis" };
    }
    const payload: JobPayload<"call.analyze"> = delivered.job.payload;
    const { workspaceId, callId } = payload;
    const logger = dependencies.logger.child({
      job: "call.analyze",
      workspaceId,
      callId,
      attempt: delivered.attempt,
    });
    const isLastAttempt = delivered.attempt >= delivered.maxAttempts;

    const db = getDb();
    const calls = await db
      .select({
        batchId: schema.call.batchId,
        agentId: schema.call.agentId,
        agentVersion: schema.call.agentVersion,
        endedAt: schema.call.endedAt,
        analyzedAt: schema.call.analyzedAt,
        variables: schema.call.variables,
      })
      .from(schema.call)
      .where(and(eq(schema.call.id, callId), eq(schema.call.workspaceId, workspaceId)))
      .limit(1);

    const call = calls[0];
    if (call === undefined) return { status: "dead_letter", reason: "call not found in workspace" };
    if (call.analyzedAt !== null) return { status: "skipped", reason: "already analysed" };
    if (call.batchId === null) return { status: "skipped", reason: "not a campaign call" };
    if (call.endedAt === null) return { status: "retry", reason: "call has not ended yet" };

    const markAnalysed = (analysis: CallAnalysis | null) =>
      db
        .update(schema.call)
        .set({
          analyzedAt: dependencies.now(),
          extractedData: analysis?.data ?? null,
          outcome: analysis?.outcome ?? null,
          summary: analysis === null || analysis.summary === "" ? null : analysis.summary,
        })
        .where(
          and(
            eq(schema.call.id, callId),
            eq(schema.call.workspaceId, workspaceId),
            isNull(schema.call.analyzedAt),
          ),
        );

    const campaigns = await db
      .select({
        goal: schema.campaign.goal,
        fields: schema.campaign.collectFields,
        outcomes: schema.campaign.outcomes,
      })
      .from(schema.campaign)
      .where(
        and(eq(schema.campaign.id, call.batchId), eq(schema.campaign.workspaceId, workspaceId)),
      )
      .limit(1);
    const brief = campaignBriefSchema.safeParse(campaigns[0] ?? {});
    if (campaigns[0] === undefined || !brief.success) {
      await markAnalysed(null);
      return { status: "skipped", reason: "campaign gone or its brief unreadable" };
    }

    const turns = await db
      .select({ role: schema.transcriptTurn.role, text: schema.transcriptTurn.text })
      .from(schema.transcriptTurn)
      .where(eq(schema.transcriptTurn.callId, callId))
      .orderBy(asc(schema.transcriptTurn.sequence));

    // Nobody spoke, so there is nothing to read: the call's own status (no answer, busy)
    // already says how it went.
    if (!turns.some((turn) => turn.role === "user" && turn.text.trim() !== "")) {
      await markAnalysed(null);
      return { status: "skipped", reason: "the callee never spoke" };
    }

    const versions = await db
      .select({ config: schema.agentVersion.config })
      .from(schema.agentVersion)
      .where(
        and(
          eq(schema.agentVersion.agentId, call.agentId),
          eq(schema.agentVersion.workspaceId, workspaceId),
          eq(schema.agentVersion.version, call.agentVersion),
        ),
      )
      .limit(1);
    const config = versions[0]?.config;
    const adapter = config === undefined ? undefined : dependencies.llmFor(config.llm.provider);
    if (config === undefined || adapter === undefined) {
      logger.error("the call's agent version or its model provider is unavailable");
      await markAnalysed(null);
      return { status: "dead_letter", reason: "no model to analyse with" };
    }

    const credentials = await dependencies.credentialFor({
      workspaceId,
      provider: config.llm.provider,
    });
    if (!credentials.ok) {
      logger.error("the model provider's key is unavailable", { code: credentials.error.code });
      await markAnalysed(null);
      return { status: "dead_letter", reason: "model provider not connected" };
    }

    const result = await analyseTranscript({
      adapter,
      llm: config.llm,
      credentials: credentials.value,
      brief: brief.data,
      transcript: turns,
      variables: call.variables,
      callDate: call.endedAt,
    });

    if (!result.ok) {
      logger.warn("the analysis failed", { code: result.error.code, lastAttempt: isLastAttempt });
      if (!isLastAttempt && result.error.retryable) {
        return { status: "retry", reason: result.error.message };
      }
      await markAnalysed(null);
      return { status: "dead_letter", reason: result.error.message };
    }

    await markAnalysed(result.value);
    logger.info("call analysed", {
      outcome: result.value.outcome ?? "none",
      fieldsFound: Object.values(result.value.data).filter((value) => value !== null).length,
    });
    return { status: "completed" };
  };
}

/**
 * Asks the model to fill in the brief from the transcript, and checks its answer.
 *
 * An error when the model fails or returns no JSON object; otherwise whatever of its
 * answer is valid, with the rest null.
 */
export async function analyseTranscript(params: {
  readonly adapter: LlmAdapter;
  readonly llm: AgentConfig["llm"];
  readonly credentials: CredentialFields;
  readonly brief: CampaignBrief;
  readonly transcript: readonly TranscriptLine[];
  readonly variables: Readonly<Record<string, string>>;
  readonly callDate: Date;
  readonly timeoutMs?: number;
}): Promise<Result<CallAnalysis>> {
  const stream = params.adapter.generate({
    config: {
      ...params.llm,
      temperature: 0,
      maxTokens: Math.max(params.llm.maxTokens, ANALYSIS_MAX_TOKENS),
    },
    credentials: params.credentials,
    messages: buildAnalysisMessages(params),
    signal: AbortSignal.timeout(params.timeoutMs ?? ANALYSIS_TIMEOUT_MS),
  });

  let reply = "";
  let failure: AppError | null = null;
  try {
    for await (const event of stream) {
      if (event.type === "text_delta") reply += event.text;
      if (event.type === "error") {
        failure = event.error;
        break;
      }
    }
  } catch (cause) {
    failure = appError("provider_error", "The model stream ended unexpectedly.", {
      retryable: true,
      cause,
    });
  }
  if (failure !== null) return err(failure);

  const analysis = parseAnalysisReply(reply, params.brief);
  if (analysis === null) {
    return err(
      appError("provider_error", "The model did not answer with the JSON it was asked for.", {
        retryable: true,
      }),
    );
  }
  return ok(analysis);
}

/**
 * The two messages the analysis sends: what to fill in and how, then the call itself.
 *
 * The rules spell out the formats `coerceCollectedValue` accepts, so a value is right the
 * first time rather than nulled. The call's date is given so "next Friday" can become a
 * real date, and the contact's own details so the model can tell a correction ("my name
 * is actually…") from what was already known.
 */
export function buildAnalysisMessages(params: {
  readonly brief: CampaignBrief;
  readonly transcript: readonly TranscriptLine[];
  readonly variables: Readonly<Record<string, string>>;
  readonly callDate: Date;
}): readonly LlmMessage[] {
  const { brief } = params;

  const fieldLines =
    brief.fields.length === 0
      ? ["(none)"]
      : brief.fields.map((field) => `- "${field.key}": ${fieldInstruction(field)}`);
  const outcomeLines =
    brief.outcomes.length === 0
      ? ["(none; answer null)"]
      : brief.outcomes.map(
          (outcome) =>
            `- "${outcome.key}": ${outcome.label}${outcome.description === "" ? "" : `. ${outcome.description}`}`,
        );

  const system = [
    "You read the transcript of a phone call an AI agent made, and fill in a form from it. Reply with one JSON object and nothing else.",
    "",
    'The object has three keys: "data", an object with one key per field below; "outcome", one outcome key below or null; and "summary", one or two sentences in English on how the call went.',
    "",
    "Rules:",
    "- Use only what the person on the call said or clearly agreed to. If a field was not established, its value is null. Never guess.",
    "- Values may be in any language on the call; write text answers in English.",
    `- Dates as YYYY-MM-DD, times as HH:MM in 24 hours. The call took place on ${params.callDate.toISOString().slice(0, 10)}; resolve relative dates such as "next Friday" from that.`,
    "- Numbers and amounts as plain JSON numbers, without currency or separators. Yes or no as true or false.",
    "- A choice must be exactly one of its options, as written.",
    "",
    brief.goal === "" ? "" : `What the call was for:\n${brief.goal}\n`,
    "Fields:",
    ...fieldLines,
    "",
    "Outcomes (pick the one that best describes how the call ended):",
    ...outcomeLines,
  ]
    .filter((line, index, lines) => !(line === "" && lines[index - 1] === ""))
    .join("\n");

  const details = Object.entries(params.variables)
    .filter(([, value]) => value.trim() !== "")
    .map(([name, value]) => `- ${name}: ${value}`);
  const transcript = params.transcript
    .filter((turn) => turn.text.trim() !== "")
    .map((turn) => `${turn.role === "user" ? "Person" : "Agent"}: ${turn.text}`);

  const user = [
    ...(details.length === 0
      ? []
      : ["What was known about the person before the call:", ...details, ""]),
    "Transcript:",
    ...transcript,
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** What a field wants, as a line of the analysis instructions. */
function fieldInstruction(field: CollectField): string {
  const kind = {
    text: "text",
    number: "number",
    amount: "number (an amount of money)",
    yes_no: "true or false",
    date: "date, YYYY-MM-DD",
    time: "time, HH:MM",
    choice: `one of ${field.options.map((option) => JSON.stringify(option)).join(", ")}`,
    phone: "phone number",
    email: "email address",
  }[field.type];
  const detail = field.description === "" ? "" : ` ${field.description}`;
  return `${field.label} (${kind}).${detail}`;
}
