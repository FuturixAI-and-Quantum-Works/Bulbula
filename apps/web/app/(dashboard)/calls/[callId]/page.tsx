import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft01Icon,
  ArrowLeft02Icon,
  ArrowRight02Icon,
  CallIncoming01Icon,
  CallOutgoing01Icon,
  GlobeIcon,
} from "@hugeicons/core-free-icons";
import {
  Badge,
  Box,
  ButtonLink,
  Card,
  DescriptionList,
  Divider,
  Heading,
  Icon,
  PageBody,
  Row,
  Stack,
  StatTile,
  Status,
  Text,
  TextLink,
  Timestamp,
  type DescriptionItem,
  type IconSvgElement,
} from "@voxai/ui";
import {
  costOfCall,
  findProvider,
  type CallDirection,
  type JsonValue,
  type RateKind,
} from "@voxai/core";
import { getDb } from "@voxai/db";
import { z } from "zod";
import { AutoRefresh } from "../../../../components/AutoRefresh";
import { CallPlaybackProvider } from "../../../../components/CallPlayback";
import { CallTranscript } from "../../../../components/CallTranscript";
import { PhoneNumber } from "../../../../components/PhoneNumber";
import { RecordingPlayer } from "../../../../components/RecordingPlayer";
import {
  callDirectionLabel,
  callStatusExplanation,
  callStatusLabel,
  callStatusTone,
  hangupDetail,
  hangupLabel,
  hangupTextTone,
  WEB_CALL_ENDPOINT,
} from "../../../../lib/call-display";
import {
  formatDateTime,
  formatDuration,
  formatLatency,
  spokenDuration,
} from "../../../../lib/format";
import { formatCollectedValue } from "../../../../lib/campaign-brief";
import { formatMoney, loadRates } from "../../../../lib/call-costs";
import { relativeTime } from "../../../../lib/format-time";
import {
  getAdjacentCalls,
  getCall,
  getCallTranscript,
  getRecordingPeaks,
} from "../../../../lib/queries/calls";
import { requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Call" };

/** How often a call that is still running re-queries its transcript. */
const LIVE_REFRESH_MS = 3000;

/**
 * One call, with its transcript.
 *
 * The ownership check matters more here than anywhere else in the product. A call
 * record holds a recording and a transcript of a real conversation with a real
 * person, so an id from the URL reaching a query unscoped by workspace is not a
 * missing filter — it is one customer listening to another's phone calls.
 *
 * That check is inside the query rather than beside it. `getCall` puts the
 * workspace id in the same `where` clause as the call id, so there is no code path
 * that holds a row and then decides whether to show it, and the transcript query
 * scopes through a join on `call` because `transcript_turn` has no workspace column
 * of its own. `notFound()` rather than a forbidden page, so the response does not
 * confirm that the id belongs to someone.
 *
 * ## What this page is for
 *
 * Someone opens it because a call went wrong and they need to know why. So the
 * order answers that: how it ended first, in one card, because it is the summary and
 * is stated once; then the conversation itself, with the recording pinned above it
 * so it stays in reach while the transcript scrolls past; and the mechanical facts in
 * a rail beside it, needed occasionally and scanned rarely.
 *
 * The transcript flows with the page. It used to scroll inside a fixed-height box,
 * which clipped turns mid-line and fought the page's own scrollbar.
 */

/** Per-direction glyph, beside the direction word. */
const directionIcon = {
  inbound: CallIncoming01Icon,
  outbound: CallOutgoing01Icon,
  web: GlobeIcon,
} as const satisfies Record<CallDirection, IconSvgElement>;

/**
 * One extracted field's value, as text.
 *
 * `extractedData` is a `jsonb` column typed as core's `JsonValue`, so a value is
 * legitimately a string, a number, a boolean, null, or a nested structure. Switching
 * on the union rather than a `typeof` check keeps this a branch over the domain type:
 * a string is shown as itself, and anything else as its JSON, because `String()` on
 * an object gives "[object Object]".
 */
function extractedValueText(value: JsonValue): string {
  // Parsed rather than `typeof`-checked. A string is the one case worth showing
  // verbatim — quoting "shipped" as `"shipped"` is noise — and everything else is
  // rendered as its JSON, because `String()` on an object gives "[object Object]".
  const asString = z.string().safeParse(value);
  return asString.success ? asString.data : JSON.stringify(value);
}

/** Each part of a call's cost, named for someone reading the bill. */
const COST_LINE_LABELS = {
  stt: "Speech to text",
  llm_input: "Model input",
  llm_output: "Model output",
  tts: "Voice",
  telephony: "Phone line",
} satisfies Record<RateKind, string>;

/** A provider id by its catalogue name, whichever kind of provider it is. */
function providerDisplayName(id: string): string {
  for (const kind of ["stt", "llm", "tts", "telephony"] as const) {
    const entry = findProvider(kind, id);
    if (entry !== undefined) return entry.name;
  }
  return id === "web" ? "Browser" : id;
}

/** How much of a part was used, in its own unit. */
function costLineQuantity(kind: RateKind, quantity: number): string {
  switch (kind) {
    case "stt":
    case "telephony":
      return `${quantity.toFixed(1)} min`;
    case "llm_input":
    case "llm_output":
      return `${Math.round(quantity * 1_000_000).toLocaleString("en-IN")} tokens`;
    case "tts":
      return `${Math.round(quantity * 1_000).toLocaleString("en-IN")} characters`;
  }
}

/**
 * What an empty transcript means, per status.
 *
 * A call with no turns is normal for most statuses and a problem for one, and an
 * empty panel that says nothing leaves the reader unsure which they are looking at.
 */
function emptyTranscriptReason(status: string): string {
  switch (status) {
    case "no_answer":
    case "busy":
    case "rejected":
      return "Nobody answered, so there was no conversation to transcribe.";
    case "failed":
      return "The call never connected, so no audio was ever transcribed.";
    case "canceled":
      return "This call was stopped before it was placed.";
    case "scheduled":
    case "queued":
    case "initiated":
    case "ringing":
      return "The call has not connected yet. Turns appear here as the conversation happens.";
    case "in_progress":
      return "The call is connected. The first turns will appear here shortly.";
    default:
      return "No turns were recorded for this call, which is unusual for a call that connected — the transcript may still be being written.";
  }
}

export default async function CallDetailPage({ params }: PageProps<"/calls/[callId]">) {
  const { callId } = await params;
  const { workspace } = await requireWorkspace(`/calls/${callId}`);

  // Scoped in the query itself. A `null` here means "no such call in this
  // workspace" and deliberately does not distinguish absent from someone else's.
  const call = await getCall(workspace.id, callId);
  if (call === null) {
    notFound();
  }

  const [turns, adjacent, rates] = await Promise.all([
    getCallTranscript(workspace.id, callId),
    getAdjacentCalls(workspace.id, { id: call.id, createdAt: call.createdAt }),
    loadRates(getDb(), workspace.id),
  ]);
  const cost = call.usage === null ? null : costOfCall(call.usage, rates);

  const isLive = call.status === "in_progress";
  const hasPlayableRecording = call.hasRecording && call.recordingStored;

  /**
   * The far end of the call: who was dialled, or who rang in. Our own number is a
   * fact in the details rail; the person on the other end is the call's identity.
   */
  const counterparty = call.direction === "inbound" ? call.fromNumber : call.toNumber;
  const ours = call.direction === "inbound" ? call.toNumber : call.fromNumber;

  /**
   * What the recording row of the details says when there is no player to show.
   *
   * Said once, in the rail, rather than as a tall empty card: a call with no
   * recording is common, and a card that exists to say "nothing here" takes the
   * place of the transcript above the fold.
   */
  const recordingNote = hasPlayableRecording
    ? null
    : call.hasRecording
      ? "The carrier has it. Our copy is still being stored, usually within a few minutes."
      : call.durationSec === 0
        ? "None, because the call was never answered."
        : "None. Recording is set per agent.";

  /**
   * The call's own facts. Assembled as data rather than as markup so the layout is
   * one decision in `DescriptionList` instead of a `Row` per pair, and so a pair
   * that does not apply is simply absent rather than rendered empty.
   */
  const facts: DescriptionItem[] = [
    {
      term: "Our number",
      value: (
        <PhoneNumber
          value={ours}
          fallback={call.direction === "web" ? WEB_CALL_ENDPOINT : "Not recorded"}
        />
      ),
    },
    {
      term: "Agent",
      value: (
        <Text as="span" size="sm">
          <TextLink as={Link} href={`/agents/${call.agentId}`}>
            {call.agentName}
          </TextLink>
          {/*
            The pinned version, beside the name. A call keeps the config it started
            with, so a transcript from three months ago can only be explained by the
            version it actually ran — and that is invisible without saying so.
          */}
          <Text as="span" size="xs" tone="subtle" mono>
            {` · v${call.agentVersion}`}
          </Text>
        </Text>
      ),
    },
  ];

  /*
    The campaign's fields with this call's answers, in the campaign's order and wording,
    and the outcome it was sorted into: undefined when the campaign defines no outcomes,
    null when none fitted. Extracted values no field names are listed separately below.
  */
  const brief = call.campaignBrief;
  const collected: DescriptionItem[] = brief.fields.map((field) => {
    const text = formatCollectedValue(field, call.extractedData?.[field.key]);
    return {
      term: field.label,
      value:
        text === "" ? (
          <Text as="span" size="sm" tone="subtle">
            Not given
          </Text>
        ) : (
          <Text as="span" size="sm">
            {text}
          </Text>
        ),
    };
  });
  const campaignOutcome =
    brief.outcomes.length === 0
      ? undefined
      : (brief.outcomes.find((outcome) => outcome.key === call.outcome) ?? null);
  const fieldKeys = new Set(brief.fields.map((field) => field.key));
  const otherExtracted = Object.entries(call.extractedData ?? {}).filter(
    ([key]) => !fieldKeys.has(key),
  );

  if (call.batchId !== null) {
    facts.push({
      term: "Campaign",
      value: (
        <Text as="span" size="sm">
          <TextLink as={Link} href={`/campaigns/${call.batchId}`}>
            {call.campaignName ?? "View campaign"}
          </TextLink>
        </Text>
      ),
    });
  }

  facts.push(
    {
      term: "Started",
      value:
        call.startedAt === null
          ? "Never connected"
          : formatDateTime(call.startedAt, workspace.timezone),
    },
    {
      term: "Ended",
      value:
        call.endedAt === null
          ? isLive
            ? "Still in progress"
            : "Not recorded"
          : formatDateTime(call.endedAt, workspace.timezone),
    },
  );

  if (call.ringDurationSec !== null) {
    facts.push({ term: "Rang for", value: `${call.ringDurationSec}s` });
  }

  facts.push({
    term: "Carrier",
    value: (
      <Text as="span" size="sm">
        {call.telephonyProvider}
        {call.providerCallId === null ? null : (
          // The carrier's own id, which is the only way to correlate this call with
          // their dashboard on a support ticket. Shown rather than hidden for exactly
          // that reason.
          <Text as="span" size="xs" tone="subtle" mono>
            {` · ${call.providerCallId}`}
          </Text>
        )}
      </Text>
    ),
  });

  if (recordingNote !== null) {
    facts.push({ term: "Recording", value: recordingNote });
  }

  /** The line under the outcome: what happened, in a sentence. */
  const outcomeSentence =
    call.hangupReason !== null
      ? hangupDetail(call.hangupReason)
      : call.status === "completed"
        ? null
        : callStatusExplanation(call.status);

  return (
    <PageBody>
      {/* A call in progress is re-queried so its transcript grows in front of the reader. */}
      {isLive ? <AutoRefresh intervalMs={LIVE_REFRESH_MS} /> : null}

      <Row gap="sm" align="center" justify="between" wrap>
        <ButtonLink
          as={Link}
          href="/calls"
          variant="ghost"
          size="sm"
          startIcon={<Icon icon={ArrowLeft01Icon} />}
        >
          All calls
        </ButtonLink>

        {/*
          Stepping between calls without going back to the list. Someone auditing a
          campaign reads twenty transcripts in a row, and returning to the list
          between each one loses their place. "Newer" leads because time runs that
          way, and each is omitted rather than disabled at the ends — a dead control
          invites a click that does nothing.
        */}
        <Row gap="xs" align="center" wrap={false}>
          {adjacent.newer === null ? null : (
            <ButtonLink
              as={Link}
              href={`/calls/${adjacent.newer}`}
              variant="ghost"
              size="sm"
              startIcon={<Icon icon={ArrowLeft02Icon} />}
            >
              Newer
            </ButtonLink>
          )}
          {adjacent.older === null ? null : (
            <ButtonLink
              as={Link}
              href={`/calls/${adjacent.older}`}
              variant="ghost"
              size="sm"
              endIcon={<Icon icon={ArrowRight02Icon} />}
            >
              Older
            </ButtonLink>
          )}
        </Row>
      </Row>

      <Stack gap="sm" as="header">
        {/*
          The far end of the call is its identity, far more than its uuid is. Set in
          the same mono formatter the list uses, so a number reads identically on both
          screens.
        */}
        <Heading level={1} size="xl">
          {call.direction === "web" ? (
            `Test call with ${call.agentName}`
          ) : (
            <PhoneNumber value={counterparty} fallback="Unknown number" size="figure" />
          )}
        </Heading>

        <Row gap="md" align="center" wrap>
          <Status tone={callStatusTone(call.status)}>{callStatusLabel(call.status)}</Status>
          <Row gap="xs" align="center" wrap={false}>
            <Text as="span" tone="muted">
              <Icon icon={directionIcon[call.direction]} size="sm" />
            </Text>
            <Text as="span" size="sm" tone="muted">
              {call.direction === "outbound"
                ? "Outbound to"
                : call.direction === "inbound"
                  ? "Inbound from"
                  : callDirectionLabel(call.direction)}
            </Text>
            <Text as="span" size="sm" tone="muted">
              <TextLink as={Link} href={`/agents/${call.agentId}`} tone="muted">
                {call.agentName}
              </TextLink>
            </Text>
          </Row>
          {call.batchId === null ? null : (
            <Text as="span" size="sm" tone="muted">
              {"in "}
              <TextLink as={Link} href={`/campaigns/${call.batchId}`} tone="muted">
                {call.campaignName ?? "a campaign"}
              </TextLink>
            </Text>
          )}
          <Text as="span" size="sm" tone="muted">
            <Timestamp
              dateTime={call.createdAt.toISOString()}
              relative={relativeTime(call.createdAt)}
              absolute={formatDateTime(call.createdAt, workspace.timezone)}
            />
          </Text>
        </Row>
      </Stack>

      {/*
        How it ended, stated once. The status and the hangup reason used to appear in
        the header and again in a card; the header now carries the status as a
        label, and this card carries the reason and the numbers. "The agent hung up"
        and "the caller hung up" are the same duration and opposite problems, so the
        reason is a sentence and not just an enum name.
      */}
      <Card>
        <Stack gap="lg">
          <Stack gap="xs">
            <Row gap="sm" align="baseline" wrap>
              <Heading level={2} size="sm">
                {call.hangupReason === null ? "Outcome" : hangupLabel(call.hangupReason)}
              </Heading>
              {call.hangupReason === null ? null : (
                <Badge size="sm" tone="neutral">
                  {hangupTextTone(call.hangupReason) === "danger"
                    ? "Needs a look"
                    : hangupTextTone(call.hangupReason) === "warning"
                      ? "Unusual ending"
                      : "Ended normally"}
                </Badge>
              )}
            </Row>

            {outcomeSentence === null ? null : (
              <Text size="sm" tone="muted" prose>
                {outcomeSentence}
              </Text>
            )}

            {/*
              The error, in the outcome card and in the danger tone. On a failed call
              this is the answer to why the user opened the page, so it sits with the
              reason rather than in a list of facts below the fold.
            */}
            {call.errorMessage === null ? null : (
              <Text size="sm" tone="danger" prose>
                {call.errorMessage}
              </Text>
            )}
            {call.answeredByVoicemail ? (
              <Text size="sm" tone="muted">
                An answering machine was detected on this call.
              </Text>
            ) : null}
            {call.providerHangupCode === null ? null : (
              <Text size="xs" tone="subtle">
                {`Carrier hangup code ${call.providerHangupCode}`}
              </Text>
            )}
          </Stack>

          <Divider subtle />

          <Box className="grid grid-cols-2 gap-6 lg:grid-cols-4">
            <StatTile
              label="Duration"
              value={call.durationSec === 0 ? "—" : formatDuration(call.durationSec)}
              detail={call.durationSec === 0 ? "Never connected" : spokenDuration(call.durationSec)}
            />
            <StatTile
              label="Exchanges"
              value={String(call.turnCount)}
              detail={
                call.talkToListenRatio === null
                  ? "Back-and-forth in the conversation"
                  : // Above about 3 the agent is lecturing rather than conversing,
                    // whatever the transcript says.
                    call.talkToListenRatio > 3
                    ? `The agent talked ${call.talkToListenRatio.toFixed(1)}× as much as the caller`
                    : `The agent talked ${call.talkToListenRatio.toFixed(1)}× as much as it listened`
              }
            />
            <StatTile
              label="Typical reply time"
              value={call.medianResponseMs === null ? "—" : formatLatency(call.medianResponseMs)}
              detail="From the caller stopping to the agent speaking"
            />
            <StatTile
              label="Slowest replies"
              value={call.p95ResponseMs === null ? "—" : formatLatency(call.p95ResponseMs)}
              detail="Only 1 in 20 replies took longer"
            />
          </Box>
        </Stack>
      </Card>

      <Box className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        {/*
          The conversation. When there is a stored recording, the player is pinned to
          the top of this column and shares a playback store with the transcript, so
          the turn being heard is marked and any turn can start playback from itself.
          Without one, the provider is absent and the turns carry no play controls.
        */}
        <CallPlaybackProvider enabled={hasPlayableRecording}>
          <Stack gap="lg" className="lg:col-span-2">
            {hasPlayableRecording ? (
              /*
              Served through our own route rather than the carrier's URL. The
              provider's link is time-limited and some are signed to expire sooner
              than their retention window, so linking it directly gives a player that
              works today and breaks silently next week.
            */
              <Card padding="sm" className="sticky top-0 z-10">
                <RecordingPlayer
                  src={`/api/calls/${call.id}/recording`}
                  peaks={getRecordingPeaks()}
                  durationSec={call.durationSec}
                />
              </Card>
            ) : null}

            <Card>
              <Stack gap="md">
                <Row gap="md" justify="between" align="center" wrap>
                  <Heading level={2} size="sm">
                    Transcript
                  </Heading>
                  {/*
                  Interruption counts beside the heading rather than buried in the
                  figures above, because they are a property of the conversation and
                  this is where someone reading it will want them. Only shown when
                  non-zero: a row of zeros is noise.
                */}
                  <Row gap="sm" align="center" wrap>
                    {call.agentInterruptedUser > 0 ? (
                      <Badge size="sm" tone="warning">
                        {`Agent cut in ${call.agentInterruptedUser}×`}
                      </Badge>
                    ) : null}
                    {call.userInterruptedAgent > 0 ? (
                      <Badge size="sm" tone="neutral">
                        {`Caller cut in ${call.userInterruptedAgent}×`}
                      </Badge>
                    ) : null}
                  </Row>
                </Row>

                <CallTranscript
                  turns={turns}
                  agentName={call.agentName}
                  isLive={isLive}
                  emptyReason={emptyTranscriptReason(call.status)}
                />
              </Stack>
            </Card>
          </Stack>
        </CallPlaybackProvider>

        <Stack gap="lg">
          {/*
            What the campaign asked this call to find out, named and formatted as the
            campaign defined it. A campaign call that has not been read yet says so, since
            its results arrive a minute or so after it ends.
          */}
          {campaignOutcome === undefined && collected.length === 0 ? null : (
            <Card>
              <Stack gap="md">
                <Heading level={2} size="sm">
                  Campaign results
                </Heading>
                {!call.isAnalyzed ? (
                  <Text size="sm" tone="muted">
                    {call.endedAt === null
                      ? "The call's answers are read once it ends."
                      : "Reading the call's answers. They usually arrive within a minute."}
                  </Text>
                ) : (
                  <DescriptionList
                    layout="stacked"
                    items={[
                      ...(campaignOutcome === undefined
                        ? []
                        : [
                            {
                              term: "Outcome",
                              value:
                                campaignOutcome === null ? (
                                  <Text as="span" size="sm" tone="muted">
                                    None of the campaign's outcomes fitted
                                  </Text>
                                ) : (
                                  <Status tone={campaignOutcome.isSuccess ? "success" : "neutral"}>
                                    {campaignOutcome.label}
                                  </Status>
                                ),
                            },
                          ]),
                      ...collected,
                    ]}
                  />
                )}
              </Stack>
            </Card>
          )}

          {/*
            What the call cost, part by part, at the workspace's rates. A part with no
            rate shows its usage and says so, rather than counting as free.
          */}
          {cost === null ? null : (
            <Card>
              <Stack gap="md">
                <Row gap="sm" align="baseline" justify="between">
                  <Heading level={2} size="sm">
                    Cost
                  </Heading>
                  <Text size="md" weight="medium" tabular>
                    {cost.lines.every((line) => line.cost === null)
                      ? "–"
                      : `${formatMoney(cost.total, workspace.currency)}${cost.isComplete ? "" : "+"}`}
                  </Text>
                </Row>
                <DescriptionList
                  layout="stacked"
                  items={cost.lines
                    .filter((line) => line.quantity > 0)
                    .map((line) => ({
                      term: `${COST_LINE_LABELS[line.kind]}${line.provider === undefined ? "" : ` · ${providerDisplayName(line.provider)}`}`,
                      value: (
                        <Text as="span" size="sm" tabular>
                          {line.cost === null ? "No rate set" : formatMoney(line.cost, workspace.currency)}
                          <Text as="span" size="xs" tone="muted">
                            {` · ${costLineQuantity(line.kind, line.quantity)}`}
                          </Text>
                        </Text>
                      ),
                    }))}
                />
                {cost.isComplete ? null : (
                  <Text size="xs" tone="muted">
                    Some parts have no rate yet, so the total is a minimum.{" "}
                    <TextLink as={Link} href="/settings/costs" variant="inline">
                      Set rates
                    </TextLink>
                  </Text>
                )}
              </Stack>
            </Card>
          )}

          {/* The summary, and any extracted data no campaign field accounts for. */}
          {call.summary === null ? null : (
            <Card>
              <Stack gap="md">
                <Heading level={2} size="sm">
                  Summary
                </Heading>
                <Text size="sm" prose>
                  {call.summary}
                </Text>
                <Text size="xs" tone="subtle">
                  Generated after the call from the transcript.
                </Text>
              </Stack>
            </Card>
          )}

          {otherExtracted.length === 0 ? null : (
            <Card>
              <Stack gap="md">
                <Heading level={2} size="sm">
                  Extracted fields
                </Heading>
                <DescriptionList
                  layout="stacked"
                  items={otherExtracted.map(([key, value]) => ({
                    term: key,
                    value: (
                      <Text as="span" size="sm" mono>
                        {extractedValueText(value)}
                      </Text>
                    ),
                  }))}
                />
              </Stack>
            </Card>
          )}

          {/* The mechanical facts, last. Needed occasionally, scanned rarely. */}
          <Card>
            <Stack gap="md">
              <Heading level={2} size="sm">
                Call details
              </Heading>
              <DescriptionList layout="stacked" items={facts} />

              {Object.keys(call.variables).length === 0 ? null : (
                <Stack gap="sm">
                  <Divider subtle />
                  <Text size="xs" tone="muted">
                    Prompt variables
                  </Text>
                  <DescriptionList
                    layout="stacked"
                    items={Object.entries(call.variables).map(([key, value]) => ({
                      term: key,
                      value: (
                        <Text as="span" size="sm" mono>
                          {value}
                        </Text>
                      ),
                    }))}
                  />
                </Stack>
              )}

              <Divider subtle />
              {/*
                The id, shown rather than hidden. It is what an API call and a support
                conversation both need, and a page that keeps it secret makes the user
                dig it out of the URL bar.
              */}
              <Text size="xs" tone="subtle" mono>
                {call.id}
              </Text>
            </Stack>
          </Card>
        </Stack>
      </Box>
    </PageBody>
  );
}
