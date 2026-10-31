import Link from "next/link";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import {
  ButtonLink,
  Card,
  EmptyState,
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
  Timestamp,
  VisuallyHidden,
} from "@voxai/ui";
import { callDirectionLabel, shownCallStatus, WEB_CALL_ENDPOINT } from "../lib/call-display";
import { formatDateTime, formatDuration, spokenDuration } from "../lib/format";
import { relativeTime } from "../lib/format-time";
import type { RecentCall } from "../lib/queries/overview";
import { PhoneNumber } from "./PhoneNumber";

/**
 * The newest calls, as a short table under the figures.
 *
 * A summary of the call log rather than a second copy of it: six rows, the columns that
 * differ between calls, and a link to the full history. Each row opens its call. The
 * line under the agent is the analysis's own summary of what the call was about, shown
 * only once there is one; a row never invents a caption.
 */

export type RecentCallsProps = {
  calls: readonly RecentCall[];
  timeZone: string;
};

/** The number on the far end: inbound arrives from it, everything else dials it. */
function counterparty(call: RecentCall): string | null {
  return call.direction === "inbound" ? call.fromNumber : call.toNumber;
}

export function RecentCalls({ calls, timeZone }: RecentCallsProps) {
  return (
    <Stack gap="md" as="section" aria-labelledby="overview-recent">
      <Row gap="md" align="baseline" justify="between">
        <Heading level={2} size="lg" id="overview-recent">
          Recent calls
        </Heading>
        <TextLink as={Link} href="/calls" tone="accent" variant="quiet">
          <Text as="span" size="sm" tone="inherit">
            View all calls
          </Text>
        </TextLink>
      </Row>

      <Card padding="none" className="overflow-hidden">
        {calls.length === 0 ? (
          <EmptyState
            title="No calls yet"
            description="The latest calls appear here as soon as an agent takes or places one."
            action={
              <ButtonLink as={Link} href="/agents" variant="secondary">
                Test an agent
              </ButtonLink>
            }
          />
        ) : (
          <Table caption="Recent calls" density="compact">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Caller</TableHeaderCell>
                <TableHeaderCell>Agent</TableHeaderCell>
                <TableHeaderCell align="end">Length</TableHeaderCell>
                <TableHeaderCell align="end">Started</TableHeaderCell>
                <TableHeaderCell align="end">
                  <VisuallyHidden>Open</VisuallyHidden>
                </TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {calls.map((call) => {
                const shown = shownCallStatus(call.status, call.isUnfinished);
                return (
                  <TableRow key={call.id} interactive>
                    <TableCell nowrap>
                      <Status tone={shown.tone} size="sm">
                        {shown.label}
                      </Status>
                    </TableCell>
                    <TableCell nowrap>
                      <Stack gap="none">
                        <Text as="span" size="sm" weight="medium">
                          <TextLink
                            as={Link}
                            href={`/calls/${call.id}`}
                            tone="inherit"
                            variant="quiet"
                          >
                            <PhoneNumber
                              value={counterparty(call)}
                              fallback={call.direction === "web" ? WEB_CALL_ENDPOINT : "—"}
                            />
                          </TextLink>
                        </Text>
                        <Text as="span" size="xs" tone="muted">
                          {callDirectionLabel(call.direction)}
                        </Text>
                      </Stack>
                    </TableCell>
                    <TableCell>
                      <Stack gap="none">
                        <Text as="span" size="sm" weight="medium">
                          {call.agentName}
                        </Text>
                        {call.summary === null ? null : (
                          <Text as="span" size="xs" tone="muted" clamp={2}>
                            {call.summary}
                          </Text>
                        )}
                      </Stack>
                    </TableCell>
                    <TableCell align="end" nowrap>
                      {call.durationSec === 0 ? (
                        <Text as="span" size="sm" tone="subtle">
                          —
                        </Text>
                      ) : (
                        <>
                          <VisuallyHidden>{spokenDuration(call.durationSec)}</VisuallyHidden>
                          <Text as="span" size="sm" mono aria-hidden="true">
                            {formatDuration(call.durationSec)}
                          </Text>
                        </>
                      )}
                    </TableCell>
                    <TableCell align="end" nowrap>
                      <Text as="span" size="sm" tone="muted">
                        <Timestamp
                          dateTime={call.createdAt.toISOString()}
                          relative={relativeTime(call.createdAt)}
                          absolute={formatDateTime(call.createdAt, timeZone)}
                        />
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
        )}
      </Card>
    </Stack>
  );
}
