"use client";

import { useState } from "react";
import {
  Calendar03Icon,
  CustomerService01Icon,
  File01Icon,
  Notification03Icon,
  PlusSignIcon,
  Target02Icon,
} from "@hugeicons/core-free-icons";
import {
  Button,
  ChoiceList,
  Field,
  Icon,
  Input,
  Row,
  Select,
  Stack,
  Text,
  type IconSvgElement,
} from "@voxai/ui";
import { AGENT_LANGUAGES } from "../../lib/agent-languages";
import {
  AGENT_TEMPLATES,
  fillBusiness,
  templateGreeting,
  type AgentTemplateId,
} from "../../lib/agent-templates";
import type { SetupState } from "./setup-state";

/**
 * Step one: what the agent is for, what it is called, and the language it speaks.
 *
 * The template is the biggest decision a business user makes here, so it leads, as one
 * list of rows. The chosen row shows the line the agent would open a call with, in the
 * language and business name already typed, so the choice is heard before it is made.
 */

const TEMPLATE_ICONS = {
  support: CustomerService01Icon,
  sales: Target02Icon,
  appointments: Calendar03Icon,
  reminders: Notification03Icon,
  blank: File01Icon,
} satisfies Record<AgentTemplateId, IconSvgElement>;

export type SetupPurposeStepProps = {
  state: SetupState;
  onChange: (patch: Partial<SetupState>) => void;
  nameError: string | undefined;
};

export function SetupPurposeStep({ state, onChange, nameError }: SetupPurposeStepProps) {
  const [isSecondOpen, setIsSecondOpen] = useState(state.secondLanguage !== null);

  return (
    <Stack gap="lg">
      <ChoiceList
        label="What is this agent for?"
        labelHidden
        value={state.templateId}
        onChange={(value) => {
          const template = AGENT_TEMPLATES.find((candidate) => candidate.id === value);
          if (template === undefined) return;
          onChange(
            state.nameEdited
              ? { templateId: template.id }
              : { templateId: template.id, name: template.defaultName },
          );
        }}
        options={AGENT_TEMPLATES.map((template) => ({
          value: template.id,
          title: template.title,
          description: template.description,
          icon: <Icon icon={TEMPLATE_ICONS[template.id]} size="sm" />,
          detail: (
            <Text
              as="span"
              tone="voice"
              truncate
              lang={state.language.startsWith("hi") ? "hi" : state.language}
              size={state.language.startsWith("hi") ? "hindi" : "sm"}
              className="block"
            >
              {fillBusiness(
                templateGreeting(template, state.language, state.voice.voiceGender),
                state.business,
              )}
            </Text>
          ),
        }))}
      />

      <Row gap="md" align="start" className="grid grid-cols-1 md:grid-cols-3">
        <Field label="Agent name" hint="Only you see this." required error={nameError}>
          {(control) => (
            <Input
              {...control}
              maxLength={100}
              value={state.name}
              onChange={(event) => onChange({ name: event.target.value, nameEdited: true })}
            />
          )}
        </Field>
        <Field label="Your business name" hint="Used in the greeting.">
          {(control) => (
            <Input
              {...control}
              maxLength={80}
              placeholder="FuturixAI"
              value={state.business}
              onChange={(event) => onChange({ business: event.target.value })}
            />
          )}
        </Field>
        <Field label="Language" hint="What it speaks and listens for first." required>
          {(control) => (
            <Select
              {...control}
              value={state.language}
              onChange={(event) => onChange({ language: event.target.value })}
            >
              {AGENT_LANGUAGES.map((language) => (
                <option key={language.tag} value={language.tag}>
                  {language.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Row>

      {isSecondOpen ? (
        <Field
          label="Also understands"
          hint="Optional. The agent switches when a caller speaks it."
        >
          {(control) => (
            <Select
              {...control}
              value={state.secondLanguage ?? ""}
              onChange={(event) =>
                onChange({ secondLanguage: event.target.value === "" ? null : event.target.value })
              }
            >
              <option value="">No second language</option>
              {AGENT_LANGUAGES.filter((language) => language.tag !== state.language).map(
                (language) => (
                  <option key={language.tag} value={language.tag}>
                    {language.label}
                  </option>
                ),
              )}
            </Select>
          )}
        </Field>
      ) : (
        <Row>
          <Button
            variant="ghost"
            size="sm"
            startIcon={<Icon icon={PlusSignIcon} size="sm" />}
            onClick={() => setIsSecondOpen(true)}
          >
            Add another language
          </Button>
        </Row>
      )}
    </Stack>
  );
}
