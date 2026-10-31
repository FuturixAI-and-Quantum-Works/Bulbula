import Link from "next/link";
import { Mic01Icon } from "@hugeicons/core-free-icons";
import {
  ButtonLink,
  Card,
  Heading,
  Icon,
  ProgressBar,
  Row,
  Stack,
  Status,
  Text,
} from "@voxai/ui";
import type { SetupStep } from "../lib/overview-metrics";

/**
 * The setup path: four steps from a fresh install to a call you can listen to.
 *
 * Reflects what is in the workspace, and the page drops it once every step is done.
 * The first unfinished step is the one with the solid button; the rest are
 * secondary, so the eye lands on what to do next instead of on four equal asks.
 * Steps are not locked behind each other. Someone who already has a number can add
 * it before connecting a carrier, and the path should not argue.
 *
 * Shown in the order a first call goes, which is not the order the checklist data is
 * built in: the test comes before the number, because a number is for callers and the
 * first caller should be you.
 */

export type SetupChecklistProps = {
  steps: readonly SetupStep[];
};

const DISPLAY_ORDER = ["providers", "agent", "test-call", "number"] as const satisfies readonly
  SetupStep["id"][];

function inDisplayOrder(steps: readonly SetupStep[]): readonly SetupStep[] {
  return steps.toSorted(
    (left, right) => DISPLAY_ORDER.indexOf(left.id) - DISPLAY_ORDER.indexOf(right.id),
  );
}

export function SetupChecklist({ steps }: SetupChecklistProps) {
  const ordered = inDisplayOrder(steps);
  const doneCount = ordered.filter((step) => step.isDone).length;
  const nextId = ordered.find((step) => !step.isDone)?.id;

  return (
    <Stack gap="md" as="section" aria-labelledby="overview-setup">
      <Row gap="lg" justify="between" align="end">
        <Stack gap="xs">
          <Heading level={2} size="lg" id="overview-setup">
            Get set up
          </Heading>
          <Text size="sm" tone="muted">
            Four steps from a fresh install to a call you can listen to. Do them in any order.
          </Text>
        </Stack>
        <Row gap="md" align="center" wrap={false}>
          <Text size="sm" tone="muted" tabular>
            {doneCount} of {ordered.length} done
          </Text>
          <ProgressBar
            label="Setup progress"
            total={ordered.length}
            size="sm"
            className="w-32"
            segments={[{ value: doneCount, label: "Steps done", tone: "success" }]}
          />
        </Row>
      </Row>

      <Row
        gap="md"
        align="stretch"
        as="ol"
        className="grid list-none grid-cols-1 m-0 p-0 sm:grid-cols-2 lg:grid-cols-4"
      >
        {ordered.map((step, index) => (
          <Card as="li" key={step.id} padding="md">
            <Stack gap="md" className="h-full">
              <Text as="span" size="xs" tone="subtle" mono>
                {String(index + 1).padStart(2, "0")}
              </Text>
              <Stack gap="xs" className="grow">
                <Text as="span" size="md" weight="medium">
                  {step.title}
                </Text>
                <Text size="sm" tone="muted">
                  {step.detail}
                </Text>
              </Stack>
              <Row gap="sm">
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
                    {...(step.id === "test-call" ? { startIcon: <Icon icon={Mic01Icon} /> } : {})}
                  >
                    {step.actionLabel}
                  </ButtonLink>
                )}
              </Row>
            </Stack>
          </Card>
        ))}
      </Row>
    </Stack>
  );
}
