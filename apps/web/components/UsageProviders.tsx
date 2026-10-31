import { Fragment } from "react";
import { findProvider } from "@voxai/core";
import { Box, Card, Divider, Heading, Row, Stack, Text } from "@voxai/ui";
import { formatCount } from "../lib/format";
import type { ProviderSlot, ProviderUsage } from "../lib/queries/usage";
import { providerSlots } from "../lib/queries/usage";
import { formatCompactCount, wholeMinutes } from "../lib/usage-format";
import { UsageShare } from "./UsageShare";

/**
 * Which providers carried the calls, and what each carried, by the part of the call.
 *
 * Only providers that took a call in the window appear, which is also the providers the
 * workspace has connected and used. The share is of calls, since every call uses exactly
 * one provider for each part; the caption says what the provider carried in the unit that
 * part is measured in: minutes of audio, tokens, characters, minutes on the line.
 */

const SLOT_HEADINGS = {
  stt: "Speech to text",
  llm: "Language model",
  tts: "Voice",
  telephony: "Phone line",
} as const satisfies Record<ProviderSlot, string>;

function carried(slot: ProviderSlot, usage: ProviderUsage): string {
  const calls = `${formatCount(usage.calls)} ${usage.calls === 1 ? "call" : "calls"}`;
  switch (slot) {
    case "stt":
      return `${calls} · ${formatCount(wholeMinutes(usage.audioSeconds))} min of audio`;
    case "llm":
      return `${calls} · ${formatCompactCount(usage.inputTokens)} tokens in, ${formatCompactCount(usage.outputTokens)} out`;
    case "tts":
      return `${calls} · ${formatCompactCount(usage.characters)} characters spoken`;
    case "telephony":
      return `${calls} · ${formatCount(wholeMinutes(usage.lineSeconds))} min on the line`;
  }
}

export type UsageProvidersProps = {
  providers: Readonly<Record<ProviderSlot, readonly ProviderUsage[]>>;
};

export function UsageProviders({ providers }: UsageProvidersProps) {
  return (
    <Card as="section" aria-labelledby="usage-by-provider">
      <Stack gap="lg">
        <Stack gap="xs">
          <Heading level={2} size="sm" id="usage-by-provider">
            By provider
          </Heading>
          <Text size="sm" tone="muted">
            The share of calls each provider handled, and what it carried.
          </Text>
        </Stack>

        {providerSlots.map((slot) => {
          const rows = providers[slot];
          if (rows.length === 0) return null;
          const total = rows.reduce((sum, row) => sum + row.calls, 0);
          return (
            <Stack key={slot} gap="sm" as="section" aria-label={SLOT_HEADINGS[slot]}>
              <Text eyebrow size="xs" tone="subtle">
                {SLOT_HEADINGS[slot]}
              </Text>
              {rows.map((row, index) => (
                <Fragment key={row.provider}>
                  {index === 0 ? null : <Divider subtle />}
                  <Row gap="lg" align="center" justify="between" wrap={false}>
                    <Stack gap="none" className="min-w-0">
                      <Text size="sm" weight="medium">
                        {findProvider(slot, row.provider)?.name ?? row.provider}
                      </Text>
                      <Text size="xs" tone="subtle">
                        {carried(slot, row)}
                      </Text>
                    </Stack>
                    <Box className="w-36 shrink-0">
                      <UsageShare part={row.calls} total={total} label="Share of calls" />
                    </Box>
                  </Row>
                </Fragment>
              ))}
            </Stack>
          );
        })}
      </Stack>
    </Card>
  );
}
