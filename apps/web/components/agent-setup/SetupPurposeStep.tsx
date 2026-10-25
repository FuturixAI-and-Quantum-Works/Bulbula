"use client";

import {
  Calendar03Icon,
  CustomerService01Icon,
  File01Icon,
  Notification03Icon,
  Target02Icon,
} from "@hugeicons/core-free-icons";
import {
  ChoiceCards,
  Field,
  Icon,
  Input,
  Row,
  Select,
  Stack,
  type IconSvgElement,
} from "@voxai/ui";
import { AGENT_LANGUAGES } from "../../lib/agent-languages";
import { AGENT_TEMPLATES, type AgentTemplateId } from "../../lib/agent-templates";
import type { SetupState } from "./setup-state";

/**
 * Step one: what the agent is for, what it is called, and the language it speaks.
 *
 * The template is the biggest decision a business user makes here, so it leads, as
 * cards rather than a select: each one says what that agent does in one line.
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
  return (
    <Stack gap="xl">
      <ChoiceCards
        label="What should this agent do?"
        options={AGENT_TEMPLATES.map((template) => ({
          value: template.id,
          title: template.title,
          description: template.description,
          icon: <Icon icon={TEMPLATE_ICONS[template.id]} size="lg" />,
        }))}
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
      />

      <Row gap="lg" align="start" className="grid grid-cols-1 md:grid-cols-2">
        <Field
          label="Agent name"
          hint="Only you see this, in your agent list."
          required
          error={nameError}
        >
          {(control) => (
            <Input
              {...control}
              maxLength={100}
              value={state.name}
              onChange={(event) => onChange({ name: event.target.value, nameEdited: true })}
            />
          )}
        </Field>
        <Field
          label="Your business name"
          hint="Used in the greeting and instructions, such as “FuturixAI”."
        >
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
      </Row>

      <Row gap="lg" align="start" className="grid grid-cols-1 md:grid-cols-2">
        <Field label="Language" hint="What the agent speaks and listens for first." required>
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
      </Row>
    </Stack>
  );
}
