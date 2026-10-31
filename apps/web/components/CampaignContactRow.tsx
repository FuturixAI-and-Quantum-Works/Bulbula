import Link from "next/link";
import { Stack, TableCell, TableRow, Text, TextLink } from "@voxai/ui";
import type { CallStatus, CollectField, ContactStatus, JsonValue } from "@voxai/core";
import { callStatusLabel } from "../lib/call-display";
import { formatCollectedValue } from "../lib/campaign-brief";
import type { ContactWait } from "../lib/contact-wait";
import { formatDuration, formatPhoneNumber } from "../lib/format";
import { ContactStatusBadge } from "./ContactStatusBadge";

/**
 * One contact of a campaign, as a row of four cells.
 *
 * Contact, state, what is happening, and the last call. The attempt number is the line
 * under the state and the outcome with the collected answers is the line under the call,
 * so a row says what it needs in the same four columns whether the campaign collects
 * nothing or six fields.
 *
 * ## What the third cell is for
 *
 * The reason, not the state. A waiting contact is in one of four situations (outside its
 * recipient's window, serving a retry interval, ready for a free slot, or unable to be
 * evaluated) and only the last is a problem, so the sentence says which. Everything else
 * describes itself from its status.
 */

export type CampaignContactRowData = {
  readonly id: string;
  readonly toNumber: string;
  readonly variables: Readonly<Record<string, string>>;
  readonly status: ContactStatus;
  readonly attempts: number;
  readonly callId: string | null;
  readonly callStatus: CallStatus | null;
  readonly callDurationSec: number | null;
  readonly callOutcome: string | null;
  readonly callData: Readonly<Record<string, JsonValue>> | null;
  readonly callSummary: string | null;
  readonly callAnalyzedAt: Date | null;
};

export type CampaignContactRowProps = {
  contact: CampaignContactRowData;
  /** Set only for a waiting contact. */
  wait: ContactWait | undefined;
  /** Outcome keys to their labels. */
  outcomeLabels: ReadonlyMap<string, string>;
  /** The fields the campaign collects, whose answers go under the call. */
  fields: readonly CollectField[];
};

/** "Attempt 2", or "Attempt 2 next" for a contact that has not been dialled again yet. */
function attemptText(status: ContactStatus, attempts: number): string | null {
  if (status === "pending") return `Attempt ${attempts + 1} next`;
  if (status === "skipped" || attempts === 0) return null;
  return `Attempt ${attempts}`;
}

function reasonText(status: ContactStatus): string {
  switch (status) {
    case "dialing":
      return "On the phone now.";
    case "done":
      return "Connected.";
    case "failed":
      return "Every attempt was used without connecting.";
    case "skipped":
      return "Never dialled: an unusable number, or the campaign was stopped.";
    case "pending":
      return "";
  }
}

export function CampaignContactRow({
  contact,
  wait,
  outcomeLabels,
  fields,
}: CampaignContactRowProps) {
  const name = contact.variables["name"] ?? contact.variables["first_name"];
  const attempt = attemptText(contact.status, contact.attempts);

  // Answers the call produced, named by the field. A label is needed: "Evening" alone
  // does not say it was the preferred slot.
  const answers = fields
    .map((field) => ({ field, text: formatCollectedValue(field, contact.callData?.[field.key]) }))
    .filter((answer) => answer.text !== "")
    .map((answer) => `${answer.field.label}: ${answer.text}`)
    .join(" · ");
  // A campaign that collects nothing still says how the call went, in the analysis's own
  // words, rather than leaving the outcome bare.
  const detail = answers !== "" ? answers : (contact.callSummary ?? "");

  const outcome =
    contact.callAnalyzedAt === null
      ? null
      : contact.callOutcome === null
        ? "No outcome"
        : (outcomeLabels.get(contact.callOutcome) ?? contact.callOutcome);

  return (
    <TableRow tone={contact.status === "dialing" ? "live" : "default"}>
      <TableCell nowrap>
        <Stack gap="none">
          <Text as="span" size="sm" mono>
            {formatPhoneNumber(contact.toNumber) ?? contact.toNumber}
          </Text>
          {name === undefined ? null : (
            <Text as="span" size="xs" tone="muted">
              {name}
            </Text>
          )}
        </Stack>
      </TableCell>

      <TableCell nowrap>
        <Stack gap="xs" align="start">
          <ContactStatusBadge status={contact.status} />
          {attempt === null ? null : (
            <Text as="span" size="xs" tone="subtle">
              {attempt}
            </Text>
          )}
        </Stack>
      </TableCell>

      <TableCell>
        {wait === undefined ? (
          <Text size="sm" tone={contact.status === "skipped" ? "warning" : "muted"}>
            {reasonText(contact.status)}
          </Text>
        ) : (
          <Text
            size="sm"
            // An unresolvable window is the one wait that is a problem rather than normal
            // operation, so it is the one that is coloured.
            tone={wait.kind === "unresolvable" ? "danger" : "muted"}
          >
            {wait.detail}
          </Text>
        )}
      </TableCell>

      <TableCell>
        {contact.callId === null || contact.callStatus === null ? (
          <Text as="span" size="sm" tone="subtle">
            No call yet
          </Text>
        ) : (
          <Stack gap="none">
            <TextLink as={Link} href={`/calls/${contact.callId}`} tone="accent" variant="quiet">
              {callStatusLabel(contact.callStatus)}
              {contact.callDurationSec === null || contact.callDurationSec === 0
                ? ""
                : ` · ${formatDuration(contact.callDurationSec)}`}
            </TextLink>
            {contact.status === "dialing" ? (
              <Text as="span" size="xs" tone="subtle">
                Outcome appears after the call
              </Text>
            ) : outcome === null ? null : (
              <Text as="span" size="xs" tone="muted" clamp={2}>
                <Text as="span" size="xs" weight="semibold" tone="default">
                  {outcome}
                </Text>
                {detail === "" ? "" : ` · ${detail}`}
              </Text>
            )}
          </Stack>
        )}
      </TableCell>
    </TableRow>
  );
}
