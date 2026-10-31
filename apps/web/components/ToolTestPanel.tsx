"use client";

import { useState, useTransition } from "react";
import { PlayIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import type { JsonValue } from "@voxai/core";
import {
  Badge,
  Button,
  Field,
  Fieldset,
  Heading,
  HelpText,
  Icon,
  Input,
  Row,
  Stack,
  Text,
} from "@voxai/ui";
import { testCustomTool } from "../app/(dashboard)/tools/custom-actions";
import type { ToolParameterDraft } from "../lib/custom-tool-form";
import type { ToolTestOutcome } from "../lib/engine-tool-test";
import { ToolTestResult } from "./ToolTestResult";

/**
 * Running the saved tool with sample values, as an agent would on a call.
 *
 * Shows exactly what the model would be told, success or failure, and how long it took
 * against the tool's time limit: a tool that takes four seconds here takes four seconds
 * of the caller's silence.
 */

export type ToolTestPanelProps = {
  toolId: string;
  /** The saved tool's details, which the test asks values for. */
  parameters: readonly ToolParameterDraft[];
  /** The saved tool's time limit, which the answer's time is read against. */
  timeoutSeconds: number;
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

export function ToolTestPanel({
  toolId,
  parameters,
  timeoutSeconds,
  hasUnsavedChanges,
}: ToolTestPanelProps) {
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
    <Stack gap="lg">
      <Row gap="md" align="start" justify="between" wrap={false}>
        <Stack gap="xs" className="min-w-0 grow">
          <Heading level={2} size="md">
            Test
          </Heading>
          <HelpText>
            Runs the saved tool with these values, the way an agent would on a call.
          </HelpText>
        </Stack>
        <Badge
          tone="neutral"
          size="sm"
          startIcon={<Icon icon={Tick02Icon} size="sm" />}
          className="shrink-0"
        >
          Saved version
        </Badge>
      </Row>

      <Fieldset legend="Values to test with" legendHidden>
        {parameters.length === 0 ? (
          <HelpText>This tool collects no details, so there is nothing to fill in.</HelpText>
        ) : null}
        {parameters.map((parameter) => (
          <Field
            key={parameter.name}
            label={
              <Text as="span" size="sm" weight="medium" mono>
                {parameter.name}
              </Text>
            }
            hint={parameter.description}
          >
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
      </Fieldset>

      <Row>
        <Button
          variant="secondary"
          loading={isPending}
          disabled={hasUnsavedChanges}
          startIcon={<Icon icon={PlayIcon} size="sm" />}
          onClick={handleRun}
        >
          {hasUnsavedChanges ? "Save to test" : "Run test"}
        </Button>
      </Row>

      {outcome === null ? null : (
        <ToolTestResult outcome={outcome} timeoutSeconds={timeoutSeconds} />
      )}
    </Stack>
  );
}
