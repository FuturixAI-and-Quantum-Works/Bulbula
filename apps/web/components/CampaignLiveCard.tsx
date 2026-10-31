import Link from "next/link";
import { Badge, Divider, Heading, LiveCard, LiveDot, Row, Stack, Text, TextLink } from "@voxai/ui";
import { formatPhoneNumber } from "../lib/format";
import type { CampaignLiveCalls } from "../lib/queries/campaign-live";
import { ElapsedTime } from "./ElapsedTime";

/**
 * The calls this campaign has on the line right now, each with a running clock.
 *
 * Shown only while there is at least one, so a quiet campaign does not carry an empty
 * teal box. The note under the list is the thing worth reading on a busy one: Pause
 * stops new dials and cannot hang up a call that has already connected.
 *
 * Each row says who is on the phone and for how long, and links to the call. It does not
 * say who is speaking: the page has no media stream for someone else's call, and a label
 * drawn from nothing would be a guess.
 */

export type CampaignLiveCardProps = {
  live: CampaignLiveCalls;
  /** The server's clock, so every running timer starts from the same reading. */
  asOf: string;
};

export function CampaignLiveCard({ live, asOf }: CampaignLiveCardProps) {
  if (live.total === 0) return null;

  const hidden = live.total - live.calls.length;

  return (
    <LiveCard aria-labelledby="campaign-live">
      <Stack gap="sm">
        <Row gap="md" align="center" justify="between">
          <Heading level={2} size="sm" id="campaign-live">
            On the phone now
          </Heading>
          <Badge tone="live" startIcon={<LiveDot />}>
            {`${live.total} live`}
          </Badge>
        </Row>

        <Stack as="ul" gap="none" className="list-none m-0 p-0">
          {live.calls.map((call) => (
            <Stack as="li" key={call.id} gap="none">
              <Divider subtle />
              <Row gap="md" align="center" justify="between" className="py-3">
                <Stack gap="none" className="min-w-0">
                  <Text as="span" size="sm" weight="semibold">
                    <TextLink as={Link} href={`/calls/${call.id}`} tone="inherit" variant="quiet">
                      {call.name ?? formatPhoneNumber(call.toNumber) ?? "Unknown number"}
                    </TextLink>
                  </Text>
                  {call.name === null ? null : (
                    <Text as="span" size="xs" tone="muted" mono>
                      {formatPhoneNumber(call.toNumber) ?? call.toNumber ?? ""}
                    </Text>
                  )}
                </Stack>
                <ElapsedTime since={call.since.toISOString()} asOf={asOf} />
              </Row>
            </Stack>
          ))}
        </Stack>

        <Text size="xs" tone="muted">
          {hidden > 0 ? `And ${hidden} more on the line. ` : ""}
          Pause stops new dials. Calls on the line finish and are recorded. A paused campaign keeps
          its progress, and Resume carries on from here.
        </Text>
      </Stack>
    </LiveCard>
  );
}
