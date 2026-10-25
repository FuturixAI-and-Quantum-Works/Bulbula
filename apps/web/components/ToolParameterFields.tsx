"use client";

import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  Card,
  Checkbox,
  Field,
  HelpText,
  Icon,
  IconButton,
  Input,
  Row,
  Select,
  Stack,
} from "@voxai/ui";
import type { FieldErrors } from "../lib/action-result";
import { parameterTypes, type ToolParameterDraft } from "../lib/custom-tool-form";

/**
 * The details an agent must collect before calling a tool, edited as a list.
 *
 * Each becomes one property of the tool's parameter schema. The description is what the
 * agent reads to know what to ask for, so it is required: "preferred_date" alone does not
 * tell the model to ask for a date in a form the endpoint understands.
 */

export type ToolParameterFieldsProps = {
  value: readonly ToolParameterDraft[];
  onChange: (next: ToolParameterDraft[]) => void;
  /** Errors keyed `parameters.<index>.<field>`, as the form's parse reports them. */
  fieldErrors: FieldErrors;
};

const TYPE_LABELS = {
  string: "Text",
  number: "Number",
  boolean: "Yes or no",
} as const satisfies Record<(typeof parameterTypes)[number], string>;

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
      ) : null}

      {value.map((parameter, index) => (
        // Index keys: rows have no id until saved, and reordering is not offered.
        <Card key={index} padding="md" variant="sunken">
          <Stack gap="sm">
            <Row
              gap="sm"
              align="start"
              className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_auto]"
            >
              <Field label="Name" required error={fieldErrors[`parameters.${index}.name`]}>
                {(control) => (
                  <Input
                    {...control}
                    placeholder="preferred_date"
                    value={parameter.name}
                    onChange={(event) => update(index, { name: event.target.value })}
                  />
                )}
              </Field>
              <Field label="Type">
                {(control) => (
                  <Select
                    {...control}
                    value={parameter.type}
                    onChange={(event) => {
                      const type = parameterTypes.find((entry) => entry === event.target.value);
                      if (type !== undefined) update(index, { type });
                    }}
                  >
                    {parameterTypes.map((type) => (
                      <option key={type} value={type}>
                        {TYPE_LABELS[type]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <IconButton
                label={`Remove ${parameter.name === "" ? "this detail" : parameter.name}`}
                icon={<Icon icon={Delete02Icon} size="sm" />}
                variant="ghost"
                className="sm:mt-6"
                onClick={() => onChange(value.filter((_, at) => at !== index))}
              />
            </Row>
            <Field
              label="What it is"
              hint="The agent reads this to know what to ask the caller."
              required
              error={fieldErrors[`parameters.${index}.description`]}
            >
              {(control) => (
                <Input
                  {...control}
                  maxLength={300}
                  placeholder="The date the caller wants, as YYYY-MM-DD"
                  value={parameter.description}
                  onChange={(event) => update(index, { description: event.target.value })}
                />
              )}
            </Field>
            <Checkbox
              label="The agent must have this before calling the tool"
              checked={parameter.required}
              onChange={(event) => update(index, { required: event.target.checked })}
            />
          </Stack>
        </Card>
      ))}

      {fieldErrors["parameters"] === undefined ? null : (
        <HelpText tone="error">{fieldErrors["parameters"]}</HelpText>
      )}

      <Row>
        <Button
          variant="secondary"
          size="sm"
          startIcon={<Icon icon={Add01Icon} size="sm" />}
          disabled={value.length >= 20}
          onClick={() =>
            onChange([...value, { name: "", type: "string", description: "", required: true }])
          }
        >
          Add a detail
        </Button>
      </Row>
    </Stack>
  );
}
