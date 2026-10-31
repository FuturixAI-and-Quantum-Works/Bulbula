"use client";

import { Alert01Icon } from "@hugeicons/core-free-icons";
import { findProvider, type AgentConfig } from "@voxai/core";
import {
  Callout,
  Card,
  DescriptionList,
  Heading,
  Icon,
  ProgressBar,
  Row,
  Stack,
  Text,
  type DescriptionItem,
} from "@voxai/ui";
import type { McpServerOption, ToolOption } from "../../lib/agent-queries";
import type { TestCallTurn } from "./test-call";

/**
 * What sits beside the live call: the settings the call is running, whether there are edits
 * it does not have, and how long the agent has taken to reply so far.
 *
 * A call runs the version that was live when it started, and a save made during the call
 * does not reach it. That is stated in the first card, because someone who edits mid-call
 * and hears no change would otherwise think the edit did not work.
 */

export type TestCallContextProps = {
  /** The saved settings, which the call is running, not the form's draft. */
  saved: AgentConfig;
  /** The version the call is running. A call cannot start without one. */
  liveVersion: number;
  savedAtLabel: string | null;
  tools: readonly ToolOption[];
  mcpServers: readonly McpServerOption[];
  /** The cards with edits the call does not have, in page order. Empty when none. */
  unsavedSections: readonly string[];
  /** The call's turns so far, for the reply times. */
  turns: readonly TestCallTurn[];
};

/** The saved voice's settings and provider, as a person would say them. */
function voiceLine(config: AgentConfig): string {
  const { synthesizer } = config;
  const provider = findProvider("tts", synthesizer.provider)?.name ?? synthesizer.provider;
  const name =
    synthesizer.voiceName === undefined || synthesizer.voiceName === ""
      ? synthesizer.voiceId
      : synthesizer.voiceName;
  return `${name}, ${provider}`;
}

/** The names of everything the agent can use during the call. */
function capabilityNames(
  config: AgentConfig,
  tools: readonly ToolOption[],
  mcpServers: readonly McpServerOption[],
): string[] {
  const names = tools.filter((tool) => config.toolIds.includes(tool.id)).map((tool) => tool.name);
  if (config.calendar !== undefined) {
    names.push(findProvider("calendar", config.calendar.provider)?.name ?? "Calendar booking");
  }
  if (config.webSearch) names.push("Web search");
  for (const server of mcpServers) {
    if (config.mcpServerIds.includes(server.id)) names.push(server.name);
  }
  return names;
}

function average(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function formatMs(ms: number): string {
  return `${Math.round(ms)} ms`;
}

/** Milliseconds as seconds when over a second, such as "1.0 s". */
function formatSlowest(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : formatMs(ms);
}

export function TestCallContext({
  saved,
  liveVersion,
  savedAtLabel,
  tools,
  mcpServers,
  unsavedSections,
  turns,
}: TestCallContextProps) {
  const measured = turns.flatMap((turn) => (turn.latency === undefined ? [] : [turn.latency]));
  const capabilities = capabilityNames(saved, tools, mcpServers);
  const greeting = saved.conversation.welcomeMessage.trim();

  const items: DescriptionItem[] = [
    {
      term: "Greeting",
      value: (
        <Text as="span" lang={saved.primaryLanguage}>
          {greeting === "" ? "None" : greeting}
        </Text>
      ),
    },
    {
      term: "Voice",
      value: (
        <Text as="span">
          {voiceLine(saved)}
          {saved.synthesizer.speed === 1 ? "" : ` at ${saved.synthesizer.speed.toFixed(2)}×`}
        </Text>
      ),
    },
    {
      term: "Hears with",
      value: (
        <Text as="span">
          {findProvider("stt", saved.transcriber.provider)?.name ?? saved.transcriber.provider}
          <Text as="span" size="data" tone="subtle" mono>
            {` · ${saved.transcriber.model}`}
            {saved.transcriber.language === undefined ? "" : ` · ${saved.transcriber.language}`}
          </Text>
        </Text>
      ),
    },
    {
      term: "Thinks with",
      value: (
        <Text as="span">
          {findProvider("llm", saved.llm.provider)?.name ?? saved.llm.provider}
          <Text as="span" size="data" tone="subtle" mono>
            {` · ${saved.llm.model}`}
          </Text>
        </Text>
      ),
    },
    {
      term: "Tools",
      value: (
        <Text as="span">{capabilities.length === 0 ? "None" : capabilities.join(", ")}</Text>
      ),
    },
  ];

  const stages =
    measured.length === 0
      ? []
      : [
          { label: "Hearing", ms: average(measured.map((latency) => latency.transcriberMs)) },
          { label: "Thinking", ms: average(measured.map((latency) => latency.llmMs)) },
          { label: "Speaking", ms: average(measured.map((latency) => latency.synthesizerMs)) },
        ];
  const totals = measured.map((latency) => latency.totalMs);
  const scale = Math.max(...stages.map((stage) => stage.ms), measured.length === 0 ? 0 : average(totals));

  return (
    <Stack gap="md">
      <Card as="section" aria-labelledby="test-call-runs" padding="lg">
        <Stack gap="md">
          <Stack gap="xs">
            <Heading level={2} size="lg" id="test-call-runs">
              What this call is running
            </Heading>
            <Text size="sm" tone="subtle">
              Version v{liveVersion}
              {savedAtLabel === null ? "" : `, saved ${savedAtLabel}`}. The call keeps these
              settings even if you save changes now.
            </Text>
          </Stack>
          <DescriptionList layout="stacked" items={items} />
        </Stack>
      </Card>

      {unsavedSections.length === 0 ? null : (
        <Callout
          tone="warning"
          title="Unsaved changes are not in this call"
          icon={<Icon icon={Alert01Icon} size="sm" />}
        >
          {unsavedSections.join(", ")}. Save them, then start a new test call to hear them.
        </Callout>
      )}

      <Card as="section" aria-labelledby="test-call-latency" padding="lg">
        <Stack gap="md">
          <Stack gap="xs">
            <Row gap="sm" align="baseline" justify="between">
              <Heading level={2} size="lg" id="test-call-latency">
                Reply time so far
              </Heading>
              <Text size="xs" tone="subtle" tabular>
                {measured.length === 1 ? "1 reply" : `${measured.length} replies`}
              </Text>
            </Row>
            <Text size="sm" tone="subtle">
              From the caller going quiet to the first sound of the agent. Average across this
              call.
            </Text>
          </Stack>

          {measured.length === 0 ? (
            <Text size="sm" tone="muted">
              Reply times appear after the agent has answered once.
            </Text>
          ) : (
            <>
              <Stack gap="sm">
                {stages.map((stage) => (
                  <Row key={stage.label} gap="md" align="center">
                    <Text size="sm" className="w-22 shrink-0">
                      {stage.label}
                    </Text>
                    <ProgressBar
                      label={stage.label}
                      total={scale}
                      segments={[{ value: stage.ms, label: "ms", tone: "neutral" }]}
                    />
                    <Text as="span" size="data" mono className="w-16 shrink-0 text-right">
                      {formatMs(stage.ms)}
                    </Text>
                  </Row>
                ))}
              </Stack>
              <Text size="xs" tone="subtle">
                The stages overlap, so a turn&apos;s total is less than the three added up. Typical
                total{" "}
                <Text as="span" size="data" mono tone="default">
                  {formatMs(average(totals))}
                </Text>
                , slowest{" "}
                <Text as="span" size="data" mono tone="default">
                  {formatSlowest(Math.max(...totals))}
                </Text>
                .
              </Text>
            </>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
