"use client";

import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { collectFieldTypes, type CollectField } from "@voxai/core";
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
  TagInput,
  Text,
} from "@voxai/ui";
import { FIELD_TYPE_LABELS, newField, relabelField } from "../lib/campaign-brief";

/**
 * The data a campaign's calls should collect, edited as a list of fields.
 *
 * After ElevenLabs' "data collection" and Bolna's extraction: each field is a name, a type,
 * and a line on what to find out. The agent is told to ask for them during the call, and
 * the worker reads the answers back out of the transcript into the campaign's results,
 * where each field becomes a column.
 *
 * The key under which a field is stored is derived from its name and shown beside it, so
 * the CSV's column names are visible before the first call, but never typed.
 */

export type CollectFieldsEditorProps = {
  value: readonly CollectField[];
  onChange: (next: readonly CollectField[]) => void;
};

/** More than this and the agent spends the call asking questions. */
const MAX_FIELDS = 30;

export function CollectFieldsEditor({ value, onChange }: CollectFieldsEditorProps) {
  function update(index: number, patch: Partial<CollectField>): void {
    onChange(value.map((field, at) => (at === index ? { ...field, ...patch } : field)));
  }

  return (
    <Stack gap="md">
      {value.length === 0 ? (
        <Text size="sm" tone="muted">
          Nothing to collect yet. Add a field for each answer you want from the call, such as a
          payment date, a rating, or whether they want a callback.
        </Text>
      ) : null}

      {value.map((field, index) => (
        <Card key={index} padding="md" variant="sunken">
          <Stack gap="md">
            <Row gap="md" align="start" wrap={false}>
              <Field
                label="Name"
                hint={field.label.trim() === "" ? undefined : `Stored as ${field.key}`}
                required
                className="min-w-0 flex-1"
              >
                {(control) => (
                  <Input
                    {...control}
                    placeholder="Payment date"
                    maxLength={80}
                    value={field.label}
                    onChange={(event) => onChange(relabelField(value, index, event.target.value))}
                  />
                )}
              </Field>
              <Field label="Type" className="w-48 shrink-0">
                {(control) => (
                  <Select
                    {...control}
                    value={field.type}
                    onChange={(event) => {
                      const type = collectFieldTypes.find((kind) => kind === event.target.value);
                      if (type !== undefined) update(index, { type });
                    }}
                  >
                    {collectFieldTypes.map((kind) => (
                      <option key={kind} value={kind}>
                        {FIELD_TYPE_LABELS[kind]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <IconButton
                label={`Remove ${field.label.trim() === "" ? "this field" : field.label}`}
                icon={<Icon icon={Delete02Icon} size="sm" />}
                className="mt-6"
                onClick={() => onChange(value.filter((_, at) => at !== index))}
              />
            </Row>

            <Field
              label="What to find out"
              hint="Tells the agent what to ask and the results what counts as an answer."
            >
              {(control) => (
                <Input
                  {...control}
                  placeholder="The date they agree to pay by. If they cannot give one, leave it empty."
                  maxLength={500}
                  value={field.description}
                  onChange={(event) => update(index, { description: event.target.value })}
                />
              )}
            </Field>

            {field.type === "choice" ? (
              <Field
                label="Answers"
                hint="The agent's answer is matched to exactly one of these. Add at least two."
                required
              >
                {(control) => (
                  <TagInput
                    {...control}
                    value={field.options}
                    onChange={(next) => update(index, { options: [...next] })}
                    placeholder="Add an answer and press Enter"
                    maxTags={20}
                    maxTagLength={80}
                    itemNoun="answer"
                  />
                )}
              </Field>
            ) : null}

            <Checkbox
              label="Needed: the agent comes back to it if it is missed"
              checked={field.required}
              onChange={(event) => update(index, { required: event.target.checked })}
            />
          </Stack>
        </Card>
      ))}

      <Row gap="md" align="center">
        <Button
          variant="secondary"
          startIcon={<Icon icon={PlusSignIcon} size="sm" />}
          disabled={value.length >= MAX_FIELDS}
          onClick={() => onChange([...value, newField(value)])}
        >
          Add a field
        </Button>
        {value.length >= MAX_FIELDS ? (
          <HelpText>
            {MAX_FIELDS} is the most one campaign can collect; more makes for a long call.
          </HelpText>
        ) : null}
      </Row>
    </Stack>
  );
}
