import Link from "next/link";
import {
  ButtonLink,
  Card,
  Divider,
  Heading,
  ProgressBar,
  Row,
  Stack,
  Status,
  Text,
} from "@voxai/ui";
import type { SetupStep } from "../lib/overview-metrics";

/**
 * The first-run checklist.
 *
 * Reflects what is in the workspace, and the page drops it once every step is done.
 * The first unfinished step is the one with the solid button; the rest are
 * secondary, so the eye lands on what to do next instead of on four equal asks.
 * Steps are not locked behind each other. Someone who already has a number can add
 * it before connecting a carrier, and the checklist should not argue.
 */

export type SetupChecklistProps = {
  steps: readonly SetupStep[];
};

export function SetupChecklist({ steps }: SetupChecklistProps) {
  const doneCount = steps.filter((step) => step.isDone).length;
  const nextId = steps.find((step) => !step.isDone)?.id;

  return (
    <Card padding="none" as="section" aria-labelledby="overview-setup">
      <Stack gap="md" className="p-4 pb-3">
        <Row gap="md" justify="between" align="baseline">
          <Stack gap="xs">
            <Heading level={2} size="sm" id="overview-setup">
              Get set up
            </Heading>
            <Text size="sm" tone="muted">
              Four steps from a fresh install to a call you can listen to.
            </Text>
          </Stack>
          <Text size="sm" tone="muted" tabular>
            {doneCount} of {steps.length} done
          </Text>
        </Row>
        <ProgressBar
          label="Setup progress"
          total={steps.length}
          size="sm"
          segments={[{ value: doneCount, label: "Steps done", tone: "success" }]}
        />
      </Stack>

      <Stack as="ol" gap="none" className="list-none m-0 p-0">
        {steps.map((step, index) => (
          <Stack as="li" key={step.id} gap="none">
            <Divider subtle />
            <Row gap="md" justify="between" align="center" className="px-4 py-3">
              <Row gap="md" align="start" className="min-w-0 flex-1 flex-nowrap">
                <Text as="span" size="sm" tone="subtle" mono className="pt-0.5">
                  {index + 1}
                </Text>
                <Stack gap="xs" className="min-w-0">
                  <Text size="sm" weight="medium">
                    {step.title}
                  </Text>
                  <Text size="xs" tone="muted">
                    {step.detail}
                  </Text>
                </Stack>
              </Row>
              {step.isDone ? (
                <Status tone="success" size="sm">
                  Done
                </Status>
              ) : (
                <ButtonLink
                  as={Link}
                  href={step.href}
                  variant={step.id === nextId ? "primary" : "secondary"}
                  size="sm"
                >
                  {step.actionLabel}
                </ButtonLink>
              )}
            </Row>
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}
