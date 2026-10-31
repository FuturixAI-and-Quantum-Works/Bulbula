import Link from "next/link";
import { Stack, Status, Text, TextLink, Tooltip, type StatusTone } from "@voxai/ui";
import { numberProblems, type ImportableCarrier, type NumberRow } from "../lib/number-routing";
import { CarrierSetupDialog } from "./CarrierSetupDialog";
import { PointAtEngineButton } from "./PointAtEngineButton";

/**
 * One row's state: a single status for the worst problem, then whatever else the user
 * needs to act on it. The status words carry the meaning, so the row tint is a second
 * channel rather than the only one.
 */

export type NumberRouteStatusProps = {
  row: NumberRow;
  /** The carrier's setup details, when the workspace has it connected. */
  carrier: ImportableCarrier | undefined;
  connectionsHref: string;
  mayAdminister: boolean;
};

type Headline = { tone: StatusTone; text: string };

export function NumberRouteStatus({
  row,
  carrier,
  connectionsHref,
  mayAdminister,
}: NumberRouteStatusProps) {
  const problems = numberProblems(row);
  const [worst, ...others] = problems;
  const { route } = row;

  const headline: Headline =
    worst === "missing"
      ? { tone: "danger", text: `Not on your ${row.providerName} account` }
      : worst === "not_routed"
        ? route.kind === "trunk"
          ? { tone: "warning", text: "On a SIP trunk" }
          : { tone: "warning", text: "Calls go elsewhere" }
        : worst === "no_agent"
          ? { tone: "warning", text: "No agent" }
          : route.kind === "unchecked"
            ? route.reason === "manual"
              ? { tone: "neutral", text: `Set up in ${row.providerName}` }
              : route.reason === "unreachable"
                ? { tone: "neutral", text: "Couldn't check" }
                : { tone: "neutral", text: "Carrier not connected" }
            : row.voiceEnabled
              ? { tone: "success", text: "Ready" }
              : { tone: "neutral", text: "Voice is off" };

  const notes: string[] = others.map((problem) =>
    problem === "no_agent" ? "No agent answers it either." : "Calls go elsewhere too.",
  );

  const canRepoint = route.kind === "elsewhere" && row.canPointAtEngine && mayAdminister;

  return (
    <Stack gap="xs" align="start">
      <Status size="sm" tone={headline.tone}>
        {headline.text}
      </Status>

      {worst === undefined && route.kind === "engine" && row.voiceEnabled ? (
        <Text size="xs" tone="subtle">
          Calls reach Bulbula
        </Text>
      ) : null}

      {worst === "no_agent" ? (
        <Text size="xs" tone="subtle">
          Choose an agent to answer it.
        </Text>
      ) : null}

      {route.kind === "elsewhere" ? (
        <Tooltip
          content={
            route.url === null
              ? `${row.providerName} has no URL set for this number.`
              : `${row.providerName} sends its calls to ${route.url}`
          }
        >
          <Text size="xs" tone="muted" tabIndex={0} className="cursor-help">
            {route.url === null ? "No URL set at the carrier" : hostOf(route.url)}
          </Text>
        </Tooltip>
      ) : null}

      {route.kind === "trunk" ? (
        <Text size="xs" tone="muted">
          A SIP trunk owns this number&apos;s calls. In the {row.providerName} console, remove it
          from the trunk, then come back and point it at Bulbula.
        </Text>
      ) : null}

      {route.kind === "missing" ? (
        <Text size="xs" tone="muted">
          Remove it, or add it back on {row.providerName}.
        </Text>
      ) : null}

      {route.kind === "unchecked" && route.reason === "unreachable" ? (
        <Text size="xs" tone="muted">
          {route.message ?? `${row.providerName} did not answer.`}
        </Text>
      ) : null}

      {route.kind === "unchecked" &&
      (route.reason === "not_connected" || (route.reason === "manual" && carrier === undefined)) ? (
        <TextLink as={Link} href={connectionsHref} variant="inline">
          <Text as="span" size="xs" tone="inherit">
            Connect {row.providerName}
          </Text>
        </TextLink>
      ) : null}

      {route.kind === "unchecked" && route.reason === "manual" && carrier !== undefined ? (
        <CarrierSetupDialog carrier={carrier} />
      ) : null}

      {notes.map((note) => (
        <Text key={note} size="xs" tone="muted">
          {note}
        </Text>
      ))}

      {canRepoint ? (
        <PointAtEngineButton numberId={row.id} providerName={row.providerName} />
      ) : null}

      {canRepoint && row.provider === "twilio" ? (
        <Text size="xs" tone="muted">
          This replaces the number&apos;s current voice application in Twilio.
        </Text>
      ) : null}
    </Stack>
  );
}

/** The host is enough to recognise where calls go; the full URL is in the tooltip. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
