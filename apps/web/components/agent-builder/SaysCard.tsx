"use client";

import { useState } from "react";
import { Maximize01Icon, Minimize01Icon } from "@hugeicons/core-free-icons";
import {
  Badge,
  Button,
  Disclosure,
  Field,
  HelpText,
  HighlightedTextarea,
  Icon,
  Input,
  Row,
  SectionCard,
  Stack,
  TagInput,
  Text,
  Textarea,
} from "@voxai/ui";
import { guided, TELEPHONY_GUIDANCE } from "../../lib/agent-guidance";
import { withAgentLanguage } from "../../lib/agent-languages";
import type { AgentDraft } from "./draft";
import { EDITOR_CARD_LABELS } from "./editor-places";
import { LanguageField } from "./LanguageField";
import type { ConfigUpdate } from "./use-agent-draft";

/**
 * What it says: the agent's name and language, the first line a caller hears, and the
 * instructions for everything after it.
 *
 * The instructions are the highest-leverage text in the whole configuration, so they get the
 * room, and an Expand button for the person who is about to work in them for a while. The
 * description and the other languages are rarely touched and sit under a fold, which opens
 * by itself when one of them has something in it or something wrong.
 */

export type SaysCardProps = {
  draft: AgentDraft;
  edit: (patch: Partial<AgentDraft>) => void;
  updateConfig: ConfigUpdate;
  errorFor: (path: string) => string | undefined;
  isEdited: boolean;
};

/** What the form refuses beyond, from the save action. */
const MAX_INSTRUCTIONS = 24_000;

/**
 * The same pattern the engine fills from the call's context, so the chips name exactly the
 * placeholders that will be replaced and none that will be spoken as written.
 */
const VARIABLE = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function variablesIn(text: string): string[] {
  return [...new Set([...text.matchAll(VARIABLE)].map((match) => match[0]))];
}

export function SaysCard({ draft, edit, updateConfig, errorFor, isEdited }: SaysCardProps) {
  const { config } = draft;
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(
    draft.description.trim() !== "" || config.additionalLanguages.length > 0,
  );
  const variables = variablesIn(draft.systemPrompt);
  const hasGreeting = config.conversation.welcomeMessage.trim() !== "";
  const hasDetailError =
    errorFor("description") !== undefined || errorFor("config.additionalLanguages") !== undefined;

  return (
    <SectionCard
      id="says"
      title={EDITOR_CARD_LABELS.says}
      aside={
        isEdited ? (
          <Badge size="sm" tone="warning">
            Edited
          </Badge>
        ) : undefined
      }
    >
      <Stack gap="lg">
        <Row gap="lg" align="start" stackOnMobile>
          <Field label="Name" required error={errorFor("name")} className="flex-1">
            {(control) => (
              <Input
                {...control}
                maxLength={100}
                value={draft.name}
                onChange={(event) => edit({ name: event.target.value })}
              />
            )}
          </Field>
          <Stack gap="none" className="flex-1">
            <LanguageField
              value={config.primaryLanguage}
              transcriberLanguage={config.transcriber.language}
              onChange={(tag) => updateConfig((current) => withAgentLanguage(current, tag))}
              error={errorFor("config.primaryLanguage") ?? errorFor("config.transcriber.language")}
            />
          </Stack>
        </Row>

        <Stack gap="sm">
          <Field
            label="First line"
            hint="Played the moment the call connects. One or two sentences."
            error={errorFor("config.conversation.welcomeMessage")}
          >
            {(control) => (
              <HighlightedTextarea
                {...control}
                rows={2}
                maxLength={1000}
                lang={config.primaryLanguage}
                value={config.conversation.welcomeMessage}
                onChange={(event) =>
                  updateConfig((current) => ({
                    ...current,
                    conversation: { ...current.conversation, welcomeMessage: event.target.value },
                  }))
                }
              />
            )}
          </Field>
          {/*
            An empty first line is legal and means the agent waits for the caller to speak
            first. That is right for some inbound agents and wrong for every outbound one,
            so it is stated rather than left to be discovered on a call.
          */}
          {hasGreeting ? null : (
            <HelpText>
              With no first line the agent stays silent until the caller speaks. On an outbound call
              that means dead air the moment they pick up.
            </HelpText>
          )}
        </Stack>

        <Stack gap="sm">
          <Field
            label="Instructions"
            hint="Who the agent is, what it does on a call and what it must never do. Write it for speech."
            required
            error={errorFor("systemPrompt")}
          >
            {(control) => (
              <HighlightedTextarea
                {...control}
                rows={isExpanded ? 28 : 10}
                maxLength={MAX_INSTRUCTIONS}
                lang={config.primaryLanguage}
                placeholder={
                  "You are Ada, the support line for Northwind Deliveries.\n\nKeep replies to one or two sentences. Ask one question at a time.\n\nIf the caller asks for a refund, transfer to a person rather than promising one."
                }
                value={draft.systemPrompt}
                onChange={(event) => edit({ systemPrompt: event.target.value })}
              />
            )}
          </Field>
          <Row gap="sm" align="center" justify="between">
            <Row gap="sm" align="center">
              <Text as="span" size="xs" tone="subtle">
                Variables, filled in during each call
              </Text>
              {variables.length === 0 ? (
                <Text as="span" size="xs" tone="subtle">
                  none yet. Write one in braces, such as {"{caller_name}"}.
                </Text>
              ) : (
                variables.map((name) => (
                  <Badge key={name} size="sm" tone="neutral" mono>
                    {name}
                  </Badge>
                ))
              )}
            </Row>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={isExpanded}
              startIcon={<Icon icon={isExpanded ? Minimize01Icon : Maximize01Icon} />}
              onClick={() => setIsExpanded((current) => !current)}
            >
              {isExpanded ? "Collapse" : "Expand"}
            </Button>
          </Row>
        </Stack>

        <Disclosure
          label="More about this agent"
          meta="Description, other languages"
          open={isDetailOpen || hasDetailError}
          onOpenChange={setIsDetailOpen}
        >
          <Stack gap="lg">
            <Field
              label="Description"
              hint="Shown in the agent list. Never spoken to a caller."
              error={errorFor("description")}
            >
              {(control) => (
                <Textarea
                  {...control}
                  rows={2}
                  maxLength={500}
                  value={draft.description}
                  onChange={(event) => edit({ description: event.target.value })}
                />
              )}
            </Field>
            <Field
              {...guided(TELEPHONY_GUIDANCE.additionalLanguages)}
              error={errorFor("config.additionalLanguages")}
            >
              {(control) => (
                <TagInput
                  {...control}
                  value={config.additionalLanguages}
                  onChange={(next) =>
                    updateConfig((current) => ({ ...current, additionalLanguages: [...next] }))
                  }
                  placeholder="hi-IN"
                  maxTags={10}
                  itemNoun="language tag"
                  normalize={(raw) => (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(raw) ? raw : null)}
                />
              )}
            </Field>
          </Stack>
        </Disclosure>
      </Stack>
    </SectionCard>
  );
}
