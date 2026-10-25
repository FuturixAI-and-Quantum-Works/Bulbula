import Link from "next/link";
import {
  Card,
  Divider,
  Heading,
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
  VoiceOrb,
} from "@voxai/ui";
import { callDirectionLabel, callStatusLabel, WEB_CALL_ENDPOINT } from "../lib/call-display";
import { formatPhoneNumber } from "../lib/format";
import type { LiveCall, LiveCalls } from "../lib/queries/overview";
import { ElapsedTime } from "./ElapsedTime";

/**
 * The calls happening right now.
 *
 * Two colours, two jobs. The orb is the voice moment and is violet: it is what an
 * agent sounds like, and it breathes only while at least one agent is talking. The
 * dots and clocks in the list are teal, the product's "live" colour, because they say
 * a call is in progress and nothing about what is being said. Red never appears here;
 * it is for failure.
 *
 * The orb takes no audio level. The dashboard has no media stream for someone else's
 * call, and a waveform driven by invented numbers would be a picture of audio that is
 * not there. So the orb is ambient (it moves, it does not track speech) and the only
 * figures on the panel are real ones.
 */

export type LiveCallsPanelProps = {
  live: LiveCalls;
  /** The server's clock, so each running timer starts from the same reading. */
  asOf: string;
};

/** A call's two ends, as one readable string. */
function route(call: LiveCall): string {
  if (call.direction === "web") return WEB_CALL_ENDPOINT;
  const from = formatPhoneNumber(call.fromNumber) ?? "Unknown";
  const to = formatPhoneNumber(call.toNumber) ?? "Unknown";
  return `${from} → ${to}`;
}

export function LiveCallsPanel({ live, asOf }: LiveCallsPanelProps) {
  const hasCalls = live.total > 0;
  const hidden = live.total - live.calls.length;

  return (
    <Card padding="sm" as="section" aria-labelledby="overview-live">
      <Row gap="sm" align="stretch" className="grid grid-cols-1 lg:grid-cols-[auto_1fr]">
        {/* A sunken well for the orb, so the voice moment has its own ground. */}
        <Card variant="sunken" padding="lg">
          <Stack gap="md" align="center" justify="center" className="h-full">
            <VoiceOrb
              size="sm"
              state={hasCalls ? "talking" : "idle"}
              label={hasCalls ? "Agents are on calls" : "No agents are on a call"}
            />
            <Stack gap="xs" align="center">
              <Heading level={2} size="sm" id="overview-live">
                Live calls
              </Heading>
              {hasCalls ? (
                <Status tone="live">{live.total} in progress</Status>
              ) : (
                <Text size="sm" tone="muted">
                  Nobody is on a call
                </Text>
              )}
            </Stack>
          </Stack>
        </Card>

        {hasCalls ? (
          <Stack gap="none" justify="center">
            <Table caption="Calls in progress" density="compact">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Agent</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Call</TableHeaderCell>
                  <TableHeaderCell align="end">Elapsed</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {live.calls.map((call) => (
                  <TableRow key={call.id} interactive>
                    <TableCell nowrap>
                      <Text as="span" size="sm" weight="medium">
                        <TextLink
                          as={Link}
                          href={`/calls/${call.id}`}
                          tone="inherit"
                          variant="quiet"
                        >
                          {call.agentName}
                        </TextLink>
                      </Text>
                    </TableCell>
                    <TableCell nowrap>
                      <Status tone="live" size="sm">
                        {call.status === "in_progress" ? "Live" : callStatusLabel(call.status)}
                      </Status>
                    </TableCell>
                    <TableCell nowrap>
                      <Stack gap="none">
                        <Text size="sm" mono>
                          {route(call)}
                        </Text>
                        <Text size="xs" tone="subtle">
                          {callDirectionLabel(call.direction)}
                        </Text>
                      </Stack>
                    </TableCell>
                    <TableCell align="end" nowrap>
                      <ElapsedTime since={call.since.toISOString()} asOf={asOf} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Divider subtle />
            <Row gap="md" justify="between" className="px-4 py-3">
              <Text size="xs" tone="subtle">
                {hidden > 0 ? `and ${hidden} more in progress. ` : ""}Updates every few seconds.
              </Text>
              <TextLink as={Link} href="/calls" tone="muted" variant="quiet">
                <Text as="span" size="xs">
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
              <Text as="span" size="sm">
                View call history
              </Text>
            </TextLink>
          </Stack>
        )}
      </Row>
    </Card>
  );
}
