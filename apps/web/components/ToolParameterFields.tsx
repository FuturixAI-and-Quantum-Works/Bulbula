"use client";

import { Add01Icon } from "@hugeicons/core-free-icons";
import { Button, HelpText, Icon, Row, Stack, Text } from "@voxai/ui";
import type { FieldErrors } from "../lib/action-result";
import type { ToolParameterDraft } from "../lib/custom-tool-form";
import { ToolParameterCard } from "./ToolParameterCard";

/**
 * The details an agent must collect before calling a tool, edited as a list.
 *
 * Each becomes one property of the tool's parameter schema. The description is what the
 * agent reads to know what to ask for, so it is required: "preferred_date" alone does not
 * tell the model to ask for a date in a form the endpoint understands.
 *
 * One sunken card per detail, with the column names said once above the first rather than
 * above every field, so a long list reads as a table of small forms.
 */

export type ToolParameterFieldsProps = {
  value: readonly ToolParameterDraft[];
  onChange: (next: ToolParameterDraft[]) => void;
  /** Errors keyed `parameters.<index>.<field>`, as the form's parse reports them. */
  fieldErrors: FieldErrors;
};

const MAX_PARAMETERS = 20;

export function ToolParameterFields({ value, onChange, fieldErrors }: ToolParameterFieldsProps) {
  function update(index: number, patch: Partial<ToolParameterDraft>): void {
    onChange(value.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)));
  }

  return (
    <Stack gap="md">
      {value.length === 0 ? (
        <HelpText>
          No details: the agent calls this tool without asking the caller for anything.
        </HelpText>
      ) : (
        <Row
          gap="sm"
          align="center"
          aria-hidden="true"
          className="hidden px-4 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_6rem_2.75rem]"
        >
          <Text as="span" eyebrow size="xs" tone="subtle">
            Name
          </Text>
          <Text as="span" eyebrow size="xs" tone="subtle">
            Type
          </Text>
          <Text as="span" eyebrow size="xs" tone="subtle">
            Required
          </Text>
        </Row>
      )}

      {value.map((parameter, index) => (
        // Index keys: rows have no id until saved, and reordering is not offered.
        <ToolParameterCard
          key={index}
          parameter={parameter}
          index={index}
          nameError={fieldErrors[`parameters.${index}.name`]}
          descriptionError={fieldErrors[`parameters.${index}.description`]}
          onChange={(patch) => update(index, patch)}
          onRemove={() => onChange(value.filter((_, at) => at !== index))}
        />
      ))}

      {fieldErrors["parameters"] === undefined ? null : (
        <HelpText tone="error">{fieldErrors["parameters"]}</HelpText>
      )}

      <Row gap="sm" align="center" justify="between">
        <Button
          variant="secondary"
          size="sm"
          startIcon={<Icon icon={Add01Icon} size="sm" />}
          disabled={value.length >= MAX_PARAMETERS}
          onClick={() =>
            onChange([...value, { name: "", type: "string", description: "", required: true }])
          }
        >
          Add a detail
        </Button>
        <Text as="span" size="xs" tone="subtle">
          {value.length} of {MAX_PARAMETERS}
        </Text>
      </Row>
    </Stack>
  );
}
