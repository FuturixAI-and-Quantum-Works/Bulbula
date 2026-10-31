"use client";

import { useId } from "react";
import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  Card,
  Checkbox,
  HelpText,
  Icon,
  IconButton,
  Input,
  Row,
  Select,
  Stack,
  Text,
} from "@voxai/ui";
import type { FieldErrors } from "../lib/action-result";
import { parameterTypes, type ToolParameterDraft } from "../lib/custom-tool-form";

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

const TYPE_LABELS = {
  string: "Text",
  number: "Number",
  boolean: "Yes or no",
} as const satisfies Record<(typeof parameterTypes)[number], string>;

/**
 * The columns of a detail's first line: name, type, required, remove. On a phone the name
 * takes a line of its own and the other three share the next.
 *
 * Fixed widths for the last two, so the column names above the first card line up with
 * the controls in every card. Written out whole, since Tailwind reads class names from the
 * source text and would not find a template built from pieces.
 */
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_6rem_2.75rem]";

type ParameterCardProps = {
  parameter: ToolParameterDraft;
  index: number;
  nameError: string | undefined;
  descriptionError: string | undefined;
  onChange: (patch: Partial<ToolParameterDraft>) => void;
  onRemove: () => void;
};

function ParameterCard({
  parameter,
  index,
  nameError,
  descriptionError,
  onChange,
  onRemove,
}: ParameterCardProps) {
  const nameErrorId = useId();
  const descriptionErrorId = useId();
  const label = parameter.name === "" ? `detail ${index + 1}` : parameter.name;

  return (
    <Card as="div" role="group" aria-label={`Detail ${label}`} padding="md" variant="sunken">
      <Stack gap="sm">
        <Row gap="sm" align="center" className={COLUMNS}>
          <Input
            aria-label={`Name of detail ${index + 1}`}
            aria-describedby={nameError === undefined ? undefined : nameErrorId}
            identifier
            required
            invalid={nameError !== undefined}
            placeholder="preferred_date"
            wrapperClassName="col-span-3 sm:col-span-1"
            value={parameter.name}
            onChange={(event) => onChange({ name: event.target.value })}
          />
          <Select
            aria-label={`Type of ${label}`}
            value={parameter.type}
            onChange={(event) => {
              const type = parameterTypes.find((entry) => entry === event.target.value);
              if (type !== undefined) onChange({ type });
            }}
          >
            {parameterTypes.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type]}
              </option>
            ))}
          </Select>
          <Checkbox
            label="Required"
            checked={parameter.required}
            onChange={(event) => onChange({ required: event.target.checked })}
          />
          <IconButton
            label={`Remove ${label}`}
            icon={<Icon icon={Delete02Icon} size="sm" />}
            variant="ghost"
            onClick={onRemove}
          />
        </Row>
        {nameError === undefined ? null : (
          <HelpText id={nameErrorId} tone="error" role="alert">
            {nameError}
          </HelpText>
        )}
        <Input
          aria-label={`What ${label} is`}
          aria-describedby={descriptionError === undefined ? undefined : descriptionErrorId}
          required
          invalid={descriptionError !== undefined}
          maxLength={300}
          placeholder="The date the caller wants, as YYYY-MM-DD"
          value={parameter.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
        {descriptionError === undefined ? null : (
          <HelpText id={descriptionErrorId} tone="error" role="alert">
            {descriptionError}
          </HelpText>
        )}
      </Stack>
    </Card>
  );
}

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
          <span />
        </Row>
      )}

      {value.map((parameter, index) => (
        // Index keys: rows have no id until saved, and reordering is not offered.
        <ParameterCard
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
