"use client";

import {
  Calendar03Icon,
  CustomerService01Icon,
  File01Icon,
  Notification03Icon,
  Target02Icon,
} from "@hugeicons/core-free-icons";
import {
  ChoiceTiles,
  Field,
  Grid,
  Icon,
  Input,
  SectionCard,
  Select,
  Stack,
  type IconSvgElement,
} from "@voxai/ui";
import { AGENT_LANGUAGES } from "../../lib/agent-languages";
import { AGENT_TEMPLATES, type AgentTemplateId } from "../../lib/agent-templates";

/**
 * The first card of the create page: what the agent is for, what it is called, and the
 * language it speaks. The template writes the name, the first line and the instructions
 * further down until the person edits them.
 */

const TEMPLATE_ICONS = {
  support: CustomerService01Icon,
  sales: Target02Icon,
  appointments: Calendar03Icon,
  reminders: Notification03Icon,
  blank: File01Icon,
} satisfies Record<AgentTemplateId, IconSvgElement>;

export type TemplateSectionProps = {
  templateId: AgentTemplateId;
  name: string;
  language: string;
  nameError: string | undefined;
  languageError: string | undefined;
  onTemplate: (templateId: AgentTemplateId) => void;
  onName: (name: string) => void;
  onLanguage: (language: string) => void;
};

export function TemplateSection({
  templateId,
  name,
  language,
  nameError,
  languageError,
  onTemplate,
  onName,
  onLanguage,
}: TemplateSectionProps) {
  return (
    <SectionCard id="start" title="Start from">
      <Stack gap="lg">
        <ChoiceTiles
          label="Template"
          labelHidden
          value={templateId}
          onChange={(value) => {
            const template = AGENT_TEMPLATES.find((candidate) => candidate.id === value);
            if (template !== undefined) onTemplate(template.id);
          }}
          options={AGENT_TEMPLATES.map((template) => ({
            value: template.id,
            label: template.title,
            icon: <Icon icon={TEMPLATE_ICONS[template.id]} />,
          }))}
        />

        <Grid columns="sm" gap="lg" align="start">
          <Field label="Name" hint="Only you see this." required error={nameError}>
            {(control) => (
              <Input
                {...control}
                maxLength={100}
                autoComplete="off"
                value={name}
                onChange={(event) => onName(event.target.value)}
              />
            )}
          </Field>
          <Field
            label="Language"
            hint="What it speaks and listens for first."
            required
            error={languageError}
          >
            {(control) => (
              <Select
                {...control}
                value={language}
                onChange={(event) => onLanguage(event.target.value)}
              >
                {AGENT_LANGUAGES.map((option) => (
                  <option key={option.tag} value={option.tag}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </Grid>
      </Stack>
    </SectionCard>
  );
}
