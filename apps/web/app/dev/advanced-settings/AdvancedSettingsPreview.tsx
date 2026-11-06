"use client";

import { useState } from "react";
import { defaultAgentConfig, type AgentConfig } from "@voxai/core";
import { Button, Row, Text } from "@voxai/ui";
import { AdvancedSettingsSheet } from "../../../components/advanced-settings/AdvancedSettingsSheet";
import { totalChangedCount, type AdvancedSectionId } from "../../../lib/advanced-settings";

/**
 * Development only: the Advanced settings sheet on a stand-in agent, held in local state
 * the way the editor holds its draft. Nothing here is saved.
 *
 * The agent starts with a few settings moved so the "N changed" pills have something to
 * say: a short reply ceiling, a low temperature, a one-word interruption threshold (which
 * warns), and a silence hangup that is shorter than the check for the caller (which warns).
 */

const EDITED: AgentConfig = {
  ...defaultAgentConfig,
  llm: { ...defaultAgentConfig.llm, maxTokens: 120, temperature: 0.4 },
  conversation: {
    ...defaultAgentConfig.conversation,
    interruptionWordCount: 1,
    checkIfUserOnline: true,
    userOnlineAfterSec: 20,
    hangupAfterSilenceSec: 15,
  },
};

/** What a refused save would say, for `?error=1`. Keyed by the same full paths the editor gets. */
const REFUSED = new Map([
  ["config.llm.temperature", "Use a number from 0 to 2."],
  ["config.guardrails.callEndHour", "Choose an hour from 0 to 23."],
]);

export type AdvancedSettingsPreviewProps = {
  startOpen: boolean;
  query: string;
  withErrors: boolean;
  focusSection: AdvancedSectionId | undefined;
};

export function AdvancedSettingsPreview({
  startOpen,
  query,
  withErrors,
  focusSection,
}: AdvancedSettingsPreviewProps) {
  const [config, setConfig] = useState(EDITED);
  const [open, setOpen] = useState(startOpen);
  const changed = totalChangedCount(config);

  return (
    <>
      <Row gap="md" align="center" wrap>
        <Button onClick={() => setOpen(true)}>Open advanced settings</Button>
        <Button variant="secondary" onClick={() => setConfig(EDITED)}>
          Put the preview agent back
        </Button>
        <Text as="span" size="sm" tone="muted">
          {changed === 0
            ? "Nothing changed from the defaults."
            : `${changed} changed from the defaults.`}
        </Text>
      </Row>
      <AdvancedSettingsSheet
        open={open}
        onOpenChange={setOpen}
        config={config}
        onChange={setConfig}
        errorFor={(path) => (withErrors ? REFUSED.get(path) : undefined)}
        focusSection={focusSection}
        initialQuery={query}
      />
    </>
  );
}
