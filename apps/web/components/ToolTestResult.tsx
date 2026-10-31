import { AlertCircleIcon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { Callout, CodeBlock, Icon, ProgressBar, Stack, Text } from "@voxai/ui";
import type { ToolTestOutcome } from "../lib/engine-tool-test";

/**
 * How a test went: how long it took against the time limit, and the exact words the model
 * would be given. A failed call is shown the same way as a good one, since the model sees
 * both and a tool that fails in a confusing way is a tool to fix.
 */

export type ToolTestResultProps = {
  outcome: ToolTestOutcome;
  timeoutSeconds: number;
};

/** Seconds to one decimal, as the page says them: "0.8". */
function seconds(milliseconds: number): string {
  return (milliseconds / 1000).toFixed(1);
}

export function ToolTestResult({ outcome, timeoutSeconds }: ToolTestResultProps) {
  if (outcome.status === "error") {
    return (
      <Callout
        tone="danger"
        title="The test could not run"
        icon={<Icon icon={AlertCircleIcon} size="sm" />}
        live
      >
        {outcome.message}
      </Callout>
    );
  }

  return (
    <>
      <Callout
        tone={outcome.succeeded ? "success" : "warning"}
        title={
          outcome.succeeded
            ? `Answered in ${seconds(outcome.durationMs)} s`
            : `Failed after ${seconds(outcome.durationMs)} s`
        }
        icon={<Icon icon={outcome.succeeded ? CheckmarkCircle02Icon : AlertCircleIcon} size="sm" />}
        live
      >
        <Stack gap="sm">
          <Text size="sm">
            {outcome.succeeded
              ? `Within the ${timeoutSeconds} s limit. A caller waits this long on a call.`
              : outcome.durationMs >= timeoutSeconds * 1000
                ? `It reached the ${timeoutSeconds} s limit. On a call the agent would be told it did not answer.`
                : "It failed before the limit. On a call the agent would be told what is below."}
          </Text>
          <ProgressBar
            label="Time used"
            total={timeoutSeconds}
            segments={[
              {
                value: Math.min(outcome.durationMs / 1000, timeoutSeconds),
                label: "seconds",
                tone: outcome.succeeded ? "success" : "warning",
              },
            ]}
          />
        </Stack>
      </Callout>

      <Stack gap="sm">
        <Text eyebrow size="xs" tone="subtle">
          What the agent would be told
        </Text>
        <CodeBlock label="What the agent would be told">{outcome.content}</CodeBlock>
      </Stack>
    </>
  );
}
