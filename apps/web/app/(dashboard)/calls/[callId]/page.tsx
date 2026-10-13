import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft01Icon,
  ArrowLeft02Icon,
  ArrowRight02Icon,
  Clock01Icon,
} from "@hugeicons/core-free-icons";
import {
  Badge,
  Box,
  BreakdownBar,
  ButtonLink,
  CallStatusDot,
  Card,
  DescriptionList,
  Divider,
  Heading,
  Icon,
  PageBody,
  PageHeader,
  Row,
  Stack,
  StatTile,
  Text,
  type DescriptionItem,
} from "@voxai/ui";
import { totalCost, type JsonValue } from "@voxai/core";
import { z } from "zod";
import { CallTranscript } from "../../../../components/CallTranscript";
import { RecordingPlayer } from "../../../../components/RecordingPlayer";
import {
  callDirectionLabel,
  callStatusDot,
  callStatusExplanation,
  callStatusLabel,
  hangupBadgeTone,
  hangupDetail,
  hangupLabel,
  WEB_CALL_ENDPOINT,
} from "../../../../lib/call-display";
import {
  formatCost,
  formatDateTime,
  formatDuration,
  formatLatency,
  formatPhoneNumber,
  spokenDuration,
} from "../../../../lib/format";
import {
  getAdjacentCalls,
  getCall,
  getCallTranscript,
  getRecordingPeaks,
} from "../../../../lib/queries/calls";
import { requireWorkspace } from "../../../../lib/session";

export const metadata: Metadata = { title: "Call" };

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
 * order answers that: how it ended and what it cost first, because those are the
 * summary; then the recording, because hearing it settles most questions; then the
 * transcript with per-turn latency, which is where a subtler problem shows up.
 */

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

  const [turns, adjacent] = await Promise.all([
    getCallTranscript(workspace.id, callId),
    getAdjacentCalls(workspace.id, { id: call.id, createdAt: call.createdAt }),
  ]);

  const cost = totalCost(call.cost);
  const isLive = call.status === "in_progress";

  /**
   * The call's own facts. Assembled as data rather than as markup so the layout is
   * one decision in `DescriptionList` instead of a `Row` per pair, and so a pair
   * that does not apply is simply absent rather than rendered empty.
   */
  const facts: DescriptionItem[] = [
    {
      term: "Direction",
      value: callDirectionLabel(call.direction),
    },
    {
      term: "From",
      value:
        formatPhoneNumber(call.fromNumber) ??
        (call.direction === "web" ? WEB_CALL_ENDPOINT : "Not recorded"),
    },
    {
      term: "To",
      value:
        formatPhoneNumber(call.toNumber) ??
        (call.direction === "web" ? WEB_CALL_ENDPOINT : "Not recorded"),
    },
    {
      term: "Agent",
      value: (
        <Text as="span" size="sm" className="[&>a]:no-underline [&>a:hover]:underline">
          <Link href={`/agents/${call.agentId}`}>{call.agentName}</Link>
          {/*
            The pinned version, beside the name. A call keeps the config it started
            with, so a transcript from three months ago can only be explained by the
            version it actually ran — and that is invisible without saying so.
          */}
          <Text as="span" size="xs" tone="subtle">
            {` · v${call.agentVersion}`}
          </Text>
        </Text>
      ),
    },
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
    {
      term: "Carrier",
      value: (
        <Text as="span" size="sm">
          {call.telephonyProvider}
          {call.providerCallId === null ? null : (
            // The carrier's own id, which is the only way to correlate this call
            // with their dashboard on a support ticket. Shown rather than hidden for
            // exactly that reason.
            <Text as="span" size="xs" tone="subtle" mono>
              {` · ${call.providerCallId}`}
            </Text>
          )}
        </Text>
      ),
    },
  ];

  if (call.ringDurationSec !== null) {
    facts.push({
      term: "Rang for",
      value: `${call.ringDurationSec}s`,
    });
  }

  if (call.batchId !== null) {
    facts.push({
      term: "Campaign",
      value: (
        <Text as="span" size="sm" className="[&>a]:no-underline [&>a:hover]:underline">
          <Link href={`/campaigns/${call.batchId}`}>View campaign</Link>
        </Text>
      ),
    });
  }

  return (
    <PageBody>
      <Stack gap="lg">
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
                variant="secondary"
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
                variant="secondary"
                size="sm"
                endIcon={<Icon icon={ArrowRight02Icon} />}
              >
                Older
              </ButtonLink>
            )}
          </Row>
        </Row>

        <PageHeader
          eyebrow="Call"
          title={
            // The two endpoints are the call's identity, far more than its uuid is.
            call.direction === "web"
              ? `Browser call with ${call.agentName}`
              : `${formatPhoneNumber(call.fromNumber) ?? "Unknown"} → ${formatPhoneNumber(call.toNumber) ?? "Unknown"}`
          }
          description={formatDateTime(call.createdAt, workspace.timezone)}
          actions={
            <Row gap="sm" align="center" wrap>
              <CallStatusDot
                status={callStatusDot(call.status)}
                label={callStatusLabel(call.status)}
              />
              {call.hangupReason === null ? null : (
                <Badge tone={hangupBadgeTone(call.hangupReason)}>
                  {hangupLabel(call.hangupReason)}
                </Badge>
              )}
            </Row>
          }
        />
      </Stack>

      {/*
        The error, first and in its own toned card. On a failed call this is the
        answer to why the user opened the page, and burying it in a list of facts
        below the fold would be perverse.
      */}
      {call.errorMessage === null ? null : (
        <Card tone="danger">
          <Stack gap="xs">
            <Text size="sm" weight="medium" tone="danger">
              This call failed
            </Text>
            <Text size="sm">{call.errorMessage}</Text>
          </Stack>
        </Card>
      )}

      {/*
        How it ended, in plain language. The most-read field on the page: "the agent
        hung up" and "the caller hung up" are the same duration and opposite
        problems, and the enum name alone does not distinguish them for anyone who
        has not read the schema.
      */}
      <Card>
        <Stack gap="md">
          <Heading level={2} size="sm">
            How this call ended
          </Heading>
          <Stack gap="sm">
            <Text size="sm">{callStatusExplanation(call.status)}</Text>
            {call.hangupReason === null ? null : (
              <Text size="sm" tone="muted">
                {hangupDetail(call.hangupReason)}
              </Text>
            )}
            {call.answeredByVoicemail ? (
              <Text size="sm" tone="muted">
                An answering machine was detected on this call.
              </Text>
            ) : null}
            {call.providerHangupCode === null ? null : (
              <Text size="xs" tone="subtle">
                {`Carrier hangup code: ${call.providerHangupCode}`}
              </Text>
            )}
          </Stack>
        </Stack>
      </Card>

      {/* The headline figures. */}
      <Row gap="md" align="stretch" className="grid grid-cols-2 lg:grid-cols-4">
        <Card elevation="flat">
          <StatTile
            label="Duration"
            value={call.durationSec === 0 ? "—" : formatDuration(call.durationSec)}
            detail={call.durationSec === 0 ? "Never connected" : spokenDuration(call.durationSec)}
          />
        </Card>
        <Card elevation="flat">
          <StatTile label="Cost" value={formatCost(cost)} detail="Across all five services" />
        </Card>
        <Card elevation="flat">
          <StatTile
            label="Turns"
            value={String(call.turnCount)}
            detail={
              call.talkToListenRatio === null
                ? "Exchanges in the conversation"
                : // Above about 3 the agent is lecturing rather than conversing,
                  // whatever the transcript says.
                  `Talk/listen ${call.talkToListenRatio.toFixed(1)}${call.talkToListenRatio > 3 ? " — agent dominates" : ""}`
            }
          />
        </Card>
        <Card elevation="flat">
          <StatTile
            label="Median response"
            value={call.medianResponseMs === null ? "—" : formatLatency(call.medianResponseMs)}
            detail={
              call.p95ResponseMs === null
                ? "Time from caller finishing to agent speaking"
                : `Worst case ${formatLatency(call.p95ResponseMs)}`
            }
          />
        </Card>
      </Row>

      {/* Recording and cost, side by side: both are summaries of the whole call. */}
      <Row gap="lg" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
        <Card elevation="flat">
          <Stack gap="md">
            <Heading level={2} size="sm">
              Recording
            </Heading>
            {call.hasRecording ? (
              call.recordingStored ? (
                /*
                  Served through our own route rather than the carrier's URL. The
                  provider's link is time-limited and some are signed to expire
                  sooner than their retention window, so linking it directly gives a
                  player that works today and breaks silently next week.
                */
                <RecordingPlayer
                  src={`/api/calls/${call.id}/recording`}
                  peaks={getRecordingPeaks()}
                  durationSec={call.durationSec}
                />
              ) : (
                // The distinction matters and is not pedantic: the carrier has the
                // audio and we have not fetched it yet, so it exists but cannot be
                // played from here.
                <Stack gap="xs">
                  <Text size="sm" tone="muted">
                    The carrier has a recording for this call, but our own copy has not been stored
                    yet.
                  </Text>
                  <Text size="xs" tone="subtle">
                    It usually lands within a few minutes of a call ending.
                  </Text>
                </Stack>
              )
            ) : (
              <Text size="sm" tone="muted">
                {call.durationSec === 0
                  ? "No recording, because this call was never answered."
                  : "No recording was made for this call. Recording is configured per agent."}
              </Text>
            )}
          </Stack>
        </Card>

        <Card elevation="flat">
          <Stack gap="md">
            <Heading level={2} size="sm">
              What it cost
            </Heading>
            {cost === 0 ? (
              <Text size="sm" tone="muted">
                This call cost nothing, because it never connected.
              </Text>
            ) : (
              <BreakdownBar
                label="Cost by service"
                segments={[
                  // Ordered by which usually dominates rather than alphabetically,
                  // so the biggest slice leads. It is nearly always speech synthesis,
                  // which surprises people.
                  {
                    label: "Speech synthesis",
                    value: call.cost.synthesizer,
                    formatted: formatCost(call.cost.synthesizer),
                  },
                  { label: "Model", value: call.cost.llm, formatted: formatCost(call.cost.llm) },
                  {
                    label: "Transcription",
                    value: call.cost.transcriber,
                    formatted: formatCost(call.cost.transcriber),
                  },
                  {
                    label: "Carrier",
                    value: call.cost.telephony,
                    formatted: formatCost(call.cost.telephony),
                  },
                  {
                    label: "Platform",
                    value: call.cost.platform,
                    formatted: formatCost(call.cost.platform),
                  },
                ]}
                footer={
                  <>
                    <Divider subtle />
                    <Row gap="sm" justify="between" align="center" wrap={false}>
                      <Text as="span" size="xs" weight="medium">
                        Total
                      </Text>
                      <Text as="span" size="sm" weight="semibold" tabular>
                        {formatCost(cost)}
                      </Text>
                    </Row>
                  </>
                }
              />
            )}
          </Stack>
        </Card>
      </Row>

      {/* The transcript. The tallest panel, and the reason for the page. */}
      <Card padding="none" elevation="flat">
        <Stack gap="none">
          <Row gap="md" justify="between" align="center" wrap className="px-4 pt-4">
            <Heading level={2} size="sm">
              Transcript
            </Heading>
            {/*
              Interruption counts beside the heading rather than buried in the
              figures above, because they are a property of the conversation and this
              is where someone reading it will want them. Only shown when non-zero: a
              row of zeros is noise.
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

          {/*
            A fixed height so the transcript scrolls inside the card rather than
            running the page to twenty thousand pixels on a long call.
            `TranscriptView` fills whatever height it is given and owns the scrolling.
          */}
          <Box className="h-panel-scroll px-1 pb-1">
            <CallTranscript
              turns={turns}
              agentName={call.agentName}
              isLive={isLive}
              emptyReason={emptyTranscriptReason(call.status)}
            />
          </Box>
        </Stack>
      </Card>

      {/* The summary and anything extracted, when they exist. */}
      {call.summary === null && call.extractedData === null ? null : (
        <Row gap="lg" align="stretch" className="grid grid-cols-1 lg:grid-cols-2">
          {call.summary === null ? null : (
            <Card elevation="flat">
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

          {call.extractedData === null ? null : (
            <Card elevation="flat">
              <Stack gap="md">
                <Heading level={2} size="sm">
                  Extracted fields
                </Heading>
                <DescriptionList
                  layout="stacked"
                  items={Object.entries(call.extractedData).map(([key, value]) => ({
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
        </Row>
      )}

      {/* The mechanical facts, last. Needed occasionally, scanned rarely. */}
      <Card elevation="flat">
        <Stack gap="md">
          <Heading level={2} size="sm">
            Call details
          </Heading>
          <DescriptionList layout="columns" items={facts} />

          {Object.keys(call.variables).length === 0 ? null : (
            <Stack gap="sm">
              <Divider subtle />
              <Text size="xs" tone="muted">
                Prompt variables
              </Text>
              <DescriptionList
                layout="inline"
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
            conversation both need, and a page that keeps it secret makes the user dig
            it out of the URL bar.
          */}
          <Row gap="sm" align="center" wrap>
            <Icon icon={Clock01Icon} size="xs" />
            <Text size="xs" tone="subtle" mono>
              {call.id}
            </Text>
          </Row>
        </Stack>
      </Card>
    </PageBody>
  );
}
