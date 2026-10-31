import Link from "next/link";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Card,
  Divider,
  Heading,
  Icon,
  IconLink,
  Row,
  Stack,
  Status,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  Text,
  TextLink,
  VisuallyHidden,
  VoiceOrb,
} from "@voxai/ui";
import { callDirectionLabel, callStatusLabel, WEB_CALL_ENDPOINT } from "../lib/call-display";
import { formatDateTimeParts, formatPhoneNumber } from "../lib/format";
import type { LiveCall, LiveCalls } from "../lib/queries/overview";
import { ElapsedTime } from "./ElapsedTime";

/**
 * The calls happening right now.
 *
 * Two colours, two jobs. The orb is the voice moment and is saffron: it is what an
 * agent sounds like, and it breathes only while at least one agent is talking. The
 * dots, clocks and the tint on each row are teal, the product's "live" colour, because
 * they say a call is in progress and nothing about what is being said. Red never
 * appears here; it is for failure.
 *
 * The orb takes no audio level. The dashboard has no media stream for someone else's
 * call, and a waveform driven by invented numbers would be a picture of audio that is
 * not there. So the orb is ambient (it moves, it does not track speech) and the only
 * figures on the panel are real ones.
 *
 * With nothing live the panel loses its teal edge and row tint and says so in one
 * line: a quiet panel should look quiet, not like a live one that happens to be empty.
 */

export type LiveCallsPanelProps = {
  live: LiveCalls;
  /** The server's clock, so each running timer starts from the same reading. */
  asOf: string;
  /** The workspace's zone, for the clock time each call started. */
  timeZone: string;
};

/** The far end of a call, and a line saying which way it went. */
function callParty(call: LiveCall) {
  if (call.direction === "web") {
    return { number: WEB_CALL_ENDPOINT, note: callDirectionLabel(call.direction) };
  }
  const from = formatPhoneNumber(call.fromNumber) ?? "Unknown";
  const to = formatPhoneNumber(call.toNumber) ?? "Unknown";
  return call.direction === "inbound"
    ? { number: from, note: `Inbound, to ${to}` }
    : { number: to, note: `Outbound, from ${from}` };
}

export function LiveCallsPanel({ live, asOf, timeZone }: LiveCallsPanelProps) {
  const hasCalls = live.total > 0;
  const hidden = live.total - live.calls.length;

  return (
    <Card
      padding="none"
      as="section"
      tone={hasCalls ? "live" : "default"}
      aria-labelledby="overview-live"
      className="overflow-hidden"
    >
      <Row gap="none" align="stretch" className="grid grid-cols-1 lg:grid-cols-[14rem_1fr]">
        <Stack
          gap="md"
          align="center"
          justify="center"
          className="border-b border-b-border-subtle p-6 lg:border-b-0 lg:border-e lg:border-e-border-subtle"
        >
          <VoiceOrb
            size="sm"
            state={hasCalls ? "talking" : "idle"}
            label={hasCalls ? "Agents are on calls" : "No agents are on a call"}
          />
          <Stack gap="xs" align="center">
            <Heading level={2} size="lg" id="overview-live">
              Live calls
            </Heading>
            {hasCalls ? (
              <Badge tone="live">{live.total} in progress</Badge>
            ) : (
              <Text size="sm" tone="muted">
                Nobody is on a call
              </Text>
            )}
          </Stack>
        </Stack>

        {hasCalls ? (
          <Stack gap="none" justify="between">
            <Table caption="Calls in progress" density="compact">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Caller</TableHeaderCell>
                  <TableHeaderCell>Agent</TableHeaderCell>
                  <TableHeaderCell align="end">Elapsed</TableHeaderCell>
                  <TableHeaderCell align="end">Started</TableHeaderCell>
                  <TableHeaderCell align="end">
                    <VisuallyHidden>Open</VisuallyHidden>
                  </TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {live.calls.map((call) => {
                  const party = callParty(call);
                  return (
                    <TableRow key={call.id} tone="live">
                      <TableCell nowrap>
                        <Status tone="live" size="sm">
                          {call.status === "in_progress" ? "Live" : callStatusLabel(call.status)}
                        </Status>
                      </TableCell>
                      <TableCell nowrap>
                        <Stack gap="none">
                          <Text as="span" size="sm" mono weight="medium">
                            <TextLink
                              as={Link}
                              href={`/calls/${call.id}`}
                              tone="inherit"
                              variant="quiet"
                            >
                              {party.number}
                            </TextLink>
                          </Text>
                          <Text as="span" size="xs" tone="muted">
                            {party.note}
                          </Text>
                        </Stack>
                      </TableCell>
                      <TableCell>
                        <Text as="span" size="sm" weight="medium">
                          {call.agentName}
                        </Text>
                      </TableCell>
                      <TableCell align="end" nowrap>
                        <ElapsedTime since={call.since.toISOString()} asOf={asOf} />
                      </TableCell>
                      <TableCell align="end" nowrap>
                        <Text as="span" size="sm" tone="muted" mono>
                          {formatDateTimeParts(call.since, timeZone).time}
                        </Text>
                      </TableCell>
                      <TableCell align="end" nowrap>
                        <IconLink
                          as={Link}
                          href={`/calls/${call.id}`}
                          label={`Open call with ${call.agentName}`}
                          size="sm"
                          icon={<Icon icon={ArrowRight01Icon} size="sm" />}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Divider subtle />
            <Row gap="md" justify="between" className="px-4 py-3">
              <Text size="xs" tone="muted">
                {hidden > 0 ? `and ${hidden} more in progress. ` : ""}Updates every few seconds.
              </Text>
              <TextLink as={Link} href="/calls?status=in_progress" tone="accent" variant="quiet">
                <Text as="span" size="xs" tone="inherit">
                  All calls
                </Text>
              </TextLink>
            </Row>
          </Stack>
        ) : (
          <Stack gap="xs" align="start" justify="center" className="p-6">
            <Heading level={3} size="sm">
              No calls in progress
            </Heading>
            <Text size="sm" tone="muted" prose>
              A call shows up here the moment it rings, with a running clock, and leaves when it
              ends. This page checks every few seconds.
            </Text>
            <TextLink as={Link} href="/calls" tone="accent" variant="inline">
              <Text as="span" size="sm" tone="inherit">
                View call history
              </Text>
            </TextLink>
          </Stack>
        )}
      </Row>
    </Card>
  );
}
