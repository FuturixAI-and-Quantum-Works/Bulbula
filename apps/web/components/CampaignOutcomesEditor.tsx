"use client";

import { Delete02Icon, PlusSignIcon } from "@hugeicons/core-free-icons";
import type { CampaignOutcome } from "@voxai/core";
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
  Stack,
  Text,
} from "@voxai/ui";
import { newOutcome, relabelOutcome } from "../lib/campaign-brief";

/**
 * How a campaign's calls can end, named by whoever runs it.
 *
 * After ElevenLabs' evaluation criteria, simplified to what a results table needs: after
 * each call one of these is picked from the transcript, and the ones marked as a success
 * are what the campaign's success rate counts. A debt reminder might have "Paid",
 * "Promised to pay" and "Disputes it"; a survey "Completed" and "Declined".
 */

export type CampaignOutcomesEditorProps = {
  value: readonly CampaignOutcome[];
  onChange: (next: readonly CampaignOutcome[]) => void;
};

/** Past this, the analysis is choosing between shades of the same result. */
const MAX_OUTCOMES = 12;

export function CampaignOutcomesEditor({ value, onChange }: CampaignOutcomesEditorProps) {
  function update(index: number, patch: Partial<CampaignOutcome>): void {
    onChange(value.map((outcome, at) => (at === index ? { ...outcome, ...patch } : outcome)));
  }

  return (
    <Stack gap="md">
      {value.length === 0 ? (
        <Text size="sm" tone="muted">
          No outcomes yet. Add the ways a call can end, such as "Promised to pay", "Wrong person"
          or "Call back later", and mark the ones that count as a success.
        </Text>
      ) : null}

      {value.map((outcome, index) => (
        <Card key={index} padding="md" variant="sunken">
          <Stack gap="md">
            <Row gap="md" align="start" wrap={false}>
              <Field
                label="Outcome"
                hint={outcome.label.trim() === "" ? undefined : `Stored as ${outcome.key}`}
                required
                className="min-w-0 flex-1"
              >
                {(control) => (
                  <Input
                    {...control}
                    placeholder="Promised to pay"
                    maxLength={60}
                    value={outcome.label}
                    onChange={(event) =>
                      onChange(relabelOutcome(value, index, event.target.value))
                    }
                  />
                )}
              </Field>
              <IconButton
                label={`Remove ${outcome.label.trim() === "" ? "this outcome" : outcome.label}`}
                icon={<Icon icon={Delete02Icon} size="sm" />}
                className="mt-6"
                onClick={() => onChange(value.filter((_, at) => at !== index))}
              />
            </Row>

            <Field label="When it applies" hint="Read when each call is sorted into an outcome.">
              {(control) => (
                <Input
                  {...control}
                  placeholder="They agreed to pay and gave a date."
                  maxLength={300}
                  value={outcome.description}
                  onChange={(event) => update(index, { description: event.target.value })}
                />
              )}
            </Field>

            <Checkbox
              label="Counts as a success"
              checked={outcome.isSuccess}
              onChange={(event) => update(index, { isSuccess: event.target.checked })}
            />
          </Stack>
        </Card>
      ))}

      <Row gap="md" align="center">
        <Button
          variant="secondary"
          startIcon={<Icon icon={PlusSignIcon} size="sm" />}
          disabled={value.length >= MAX_OUTCOMES}
          onClick={() => onChange([...value, newOutcome(value)])}
        >
          Add an outcome
        </Button>
        {value.length >= MAX_OUTCOMES ? (
          <HelpText>{MAX_OUTCOMES} is the most one campaign can have.</HelpText>
        ) : null}
      </Row>
    </Stack>
  );
}
