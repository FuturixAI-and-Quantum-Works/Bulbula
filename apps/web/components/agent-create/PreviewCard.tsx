"use client";

import { useId } from "react";
import { Mic01Icon } from "@hugeicons/core-free-icons";
import {
  Aura,
  Badge,
  Button,
  Card,
  DescriptionList,
  Heading,
  Icon,
  Row,
  Stack,
  Text,
  VoiceOrb,
} from "@voxai/ui";
import { languageLabel } from "../../lib/agent-languages";
import { providerLabel, STACK_LAYER_COPY, type StackKind } from "../../lib/stack-layers";
import type { StackSlots } from "../../lib/stack-presets";

/**
 * The agent as it will be, beside the form: its orb, name, language and voice, who hears,
 * thinks and speaks for it, and a button that creates it and opens its page to talk to.
 *
 * Nothing here is a call. The orb rests, and "Test call" does what Create does, then lands
 * on the agent's page, where the call itself runs. A disabled button says why in the line
 * under it, so the reason is there for a screen reader and not only in a tooltip.
 */

export type PreviewCardProps = {
  name: string;
  language: string;
  voiceName: string | undefined;
  stack: StackSlots;
  /** Why the agent cannot be created yet, or null when it can. */
  blocker: string | null;
  isCreating: boolean;
  onTestCall: () => void;
};

const NOT_CHOSEN = "Not chosen";

function layerName(stack: StackSlots, kind: StackKind): string {
  const provider = stack[kind].provider;
  return provider === "" ? NOT_CHOSEN : providerLabel(kind, provider);
}

export function PreviewCard({
  name,
  language,
  voiceName,
  stack,
  blocker,
  isCreating,
  onTestCall,
}: PreviewCardProps) {
  const headingId = useId();
  const helpId = useId();
  const displayName = name.trim() === "" ? "Untitled agent" : name.trim();

  return (
    <Card padding="none" className="overflow-hidden">
      <Aura>
        <Stack gap="xs" align="center" className="px-5 pt-4 pb-5">
          <Row justify="end" className="w-full">
            <Badge>Draft</Badge>
          </Row>
          <VoiceOrb state="idle" label={`${displayName} is idle`} />
          <Heading level={2} size="sm" id={headingId} className="text-center">
            {displayName}
          </Heading>
          <Text size="xs" tone="muted">
            {languageLabel(language)} · {voiceName ?? "No voice yet"}
          </Text>
        </Stack>
      </Aura>
      <Stack gap="lg" className="p-5">
        <DescriptionList
          layout="rows"
          items={[
            { term: STACK_LAYER_COPY.stt.role, value: layerName(stack, "stt") },
            { term: STACK_LAYER_COPY.llm.role, value: layerName(stack, "llm") },
            { term: STACK_LAYER_COPY.tts.role, value: layerName(stack, "tts") },
          ]}
        />
        <Stack gap="sm">
          <Button
            variant="voice"
            size="lg"
            fullWidth
            startIcon={<Icon icon={Mic01Icon} />}
            loading={isCreating}
            disabled={blocker !== null}
            aria-describedby={helpId}
            onClick={onTestCall}
          >
            Test call
          </Button>
          <Text id={helpId} size="xs" tone="subtle" className="text-center text-pretty">
            {blocker ??
              "Creates the agent and opens its page to talk to it in this browser. No phone number needed."}
          </Text>
        </Stack>
      </Stack>
    </Card>
  );
}
