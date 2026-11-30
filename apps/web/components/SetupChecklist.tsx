"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Mic01Icon } from "@hugeicons/core-free-icons";
import {
  Button,
  ButtonLink,
  Card,
  Heading,
  Icon,
  ItemRow,
  MonogramTile,
  ProgressBar,
  Row,
  RowList,
  Stack,
  Status,
  Text,
} from "@voxai/ui";
import type { SetupStep } from "../lib/overview-metrics";

/**
 * The setup path: four steps from a fresh install to a call you can listen to.
 *
 * One list rather than four cards. Four equal boxes gave a finished step the same weight
 * as the one still to do; in a list the finished ones go quiet and the next one is the
 * only row with a solid button.
 *
 * `isCompact` is for a workspace that is already running. There the path is one line,
 * how far along it is and the next step's button, with the full list behind "Show steps",
 * because the person has calls and agents to look at and setup is no longer the page.
 * The page drops it once every step is done.
 *
 * Shown in the order a first call goes: the test comes before the number, because a
 * number is for callers and the first caller should be you.
 */

export type SetupChecklistProps = {
  steps: readonly SetupStep[];
  /** One line with the steps behind a toggle, for a workspace already taking calls. */
  isCompact?: boolean;
};

const DISPLAY_ORDER = [
  "providers",
  "agent",
  "test-call",
  "number",
] as const satisfies readonly SetupStep["id"][];

function inDisplayOrder(steps: readonly SetupStep[]): readonly SetupStep[] {
  return steps.toSorted(
    (left, right) => DISPLAY_ORDER.indexOf(left.id) - DISPLAY_ORDER.indexOf(right.id),
  );
}

function StepButton({ step, isNext }: { step: SetupStep; isNext: boolean }) {
  return (
    <ButtonLink
      as={Link}
      href={step.href}
      variant={isNext ? "primary" : "secondary"}
      size="sm"
      {...(step.id === "test-call" ? { startIcon: <Icon icon={Mic01Icon} /> } : {})}
    >
      {step.actionLabel}
    </ButtonLink>
  );
}

export function SetupChecklist({ steps, isCompact = false }: SetupChecklistProps) {
  const [isOpen, setIsOpen] = useState(false);
  const listId = useId();
  const ordered = inDisplayOrder(steps);
  const doneCount = ordered.filter((step) => step.isDone).length;
  const next = ordered.find((step) => !step.isDone);

  const list = (
    <RowList label="Setup steps">
      {ordered.map((step, index) => (
        <ItemRow
          key={step.id}
          data-item={step.id}
          leading={<MonogramTile name={String(index + 1)} dimmed={step.isDone} />}
          title={step.title}
          description={step.detail}
          action={
            step.isDone ? (
              <Status tone="success" size="sm">
                Done
              </Status>
            ) : (
              <StepButton step={step} isNext={step.id === next?.id} />
            )
          }
        />
      ))}
    </RowList>
  );

  const progress = (
    <Row gap="md" align="center" wrap={false}>
      <Text size="sm" tone="muted" tabular>
        {doneCount} of {ordered.length} done
      </Text>
      <ProgressBar
        label="Setup progress"
        total={ordered.length}
        size="sm"
        className="w-24"
        segments={[{ value: doneCount, label: "Steps done", tone: "success" }]}
      />
    </Row>
  );

  if (!isCompact) {
    return (
      <Stack gap="md" as="section" aria-labelledby="overview-setup">
        <Row gap="lg" justify="between" align="end">
          <Stack gap="xs">
            <Heading level={2} size="lg" id="overview-setup">
              Get set up
            </Heading>
            <Text size="sm" tone="muted">
              Four steps to a call you can listen to. Do them in any order.
            </Text>
          </Stack>
          {progress}
        </Row>
        {list}
      </Stack>
    );
  }

  return (
    <Card as="section" padding="md" aria-labelledby="overview-setup">
      <Stack gap="md">
        <Row gap="md" justify="between" align="center">
          <Stack gap="xs" className="min-w-0">
            <Heading level={2} size="sm" id="overview-setup">
              Finish setting up
            </Heading>
            {next === undefined ? null : (
              <Text size="sm" tone="muted">
                Next: {next.title.toLowerCase()}. {next.detail}
              </Text>
            )}
          </Stack>
          <Row gap="md" align="center">
            {progress}
            {next === undefined ? null : <StepButton step={next} isNext />}
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={isOpen}
              aria-controls={listId}
              onClick={() => setIsOpen((open) => !open)}
            >
              {isOpen ? "Hide steps" : "Show steps"}
            </Button>
          </Row>
        </Row>
        {isOpen ? <Stack id={listId}>{list}</Stack> : null}
      </Stack>
    </Card>
  );
}
