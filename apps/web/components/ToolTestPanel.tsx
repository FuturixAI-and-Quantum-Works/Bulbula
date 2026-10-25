"use client";

import { useState, useTransition } from "react";
import type { JsonValue } from "@voxai/core";
import { Button, Callout, Card, Field, Fieldset, Input, Stack, Text } from "@voxai/ui";
import { testCustomTool } from "../app/(dashboard)/tools/custom-actions";
import type { ToolParameterDraft } from "../lib/custom-tool-form";
import type { ToolTestOutcome } from "../lib/engine-tool-test";

/**
 * Running the saved tool with sample values, as an agent would on a call.
 *
 * Shows exactly what the model would be told, success or failure, and how long it took:
 * a tool that takes four seconds here takes four seconds of the caller's silence.
 */

export type ToolTestPanelProps = {
  toolId: string;
  /** The saved tool's details, which the test asks values for. */
  parameters: readonly ToolParameterDraft[];
  /** Unsaved edits are not what the engine would run, so the test waits for a save. */
  hasUnsavedChanges: boolean;
};

/** A typed value as the JSON the agent would send, or undefined to leave it out. */
function sampleValue(parameter: ToolParameterDraft, raw: string): JsonValue | undefined {
  if (raw.trim() === "") return undefined;
  if (parameter.type === "number") {
    const number = Number(raw);
    return Number.isFinite(number) ? number : raw;
  }
  if (parameter.type === "boolean") return /^(true|yes|1|haan|हाँ)$/i.test(raw.trim());
  return raw;
}

export function ToolTestPanel({ toolId, parameters, hasUnsavedChanges }: ToolTestPanelProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<ToolTestOutcome | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleRun(): void {
    const args: Record<string, JsonValue> = {};
    for (const parameter of parameters) {
      const value = sampleValue(parameter, values[parameter.name] ?? "");
      if (value !== undefined) args[parameter.name] = value;
    }
    startTransition(async () => {
      setOutcome(await testCustomTool(toolId, args));
    });
  }

  return (
    <Fieldset
      legend="Test"
      hint="Runs the saved tool with these values, the way an agent would on a call."
    >
      <Stack gap="md">
        {parameters.map((parameter) => (
          <Field key={parameter.name} label={parameter.name} hint={parameter.description}>
            {(control) => (
              <Input
                {...control}
                value={values[parameter.name] ?? ""}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [parameter.name]: event.target.value }))
                }
              />
            )}
          </Field>
        ))}

        <Button
          variant="secondary"
          loading={isPending}
          disabled={hasUnsavedChanges}
          onClick={handleRun}
        >
          {hasUnsavedChanges ? "Save to test" : "Run test"}
        </Button>

        {outcome === null ? null : outcome.status === "error" ? (
          <Callout tone="danger" title="The test could not run" live>
            {outcome.message}
          </Callout>
        ) : (
          <Callout
            tone={outcome.succeeded ? "success" : "warning"}
            title={
              outcome.succeeded
                ? `Answered in ${(outcome.durationMs / 1000).toFixed(1)} s`
                : `Failed after ${(outcome.durationMs / 1000).toFixed(1)} s`
            }
            live
          >
            <Stack gap="xs">
              <Text size="sm" tone="muted">
                What the agent would be told:
              </Text>
              <Card variant="sunken" padding="sm">
                <Text size="sm" mono>
                  {outcome.content}
                </Text>
              </Card>
            </Stack>
          </Callout>
        )}
      </Stack>
    </Fieldset>
  );
}
