"use client";

import { useId } from "react";
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { Card, Checkbox, HelpText, Icon, IconButton, Input, Row, Select, Stack } from "@voxai/ui";
import { parameterTypes, type ToolParameterDraft } from "../lib/custom-tool-form";

/**
 * One detail an agent collects before calling a tool: its name, type, whether it is
 * required, and the description the agent reads to know what to ask for.
 */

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

export type ToolParameterCardProps = {
  parameter: ToolParameterDraft;
  index: number;
  nameError: string | undefined;
  descriptionError: string | undefined;
  onChange: (patch: Partial<ToolParameterDraft>) => void;
  onRemove: () => void;
};

export function ToolParameterCard({
  parameter,
  index,
  nameError,
  descriptionError,
  onChange,
  onRemove,
}: ToolParameterCardProps) {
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
