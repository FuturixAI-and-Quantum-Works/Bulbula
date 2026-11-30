import { Button, Card, Heading, Row, Stack, Status, Text } from "@voxai/ui";
import type { ProviderKind } from "@voxai/core";
import { callNeeds, layerFor, type ConnectionItem } from "../lib/connections";

/**
 * One line on what a call needs and what is missing: "3 of 4 jobs covered", a mark per
 * job, and a button for the first job with no provider.
 *
 * It replaces a row of four job cards that each said "Needs a provider" in a box of its
 * own. Four boxes made four equal asks of the eye; this is one sentence and the one thing
 * to do next. The button does not connect anything itself: it narrows the list below to
 * providers that do the job, because which one to pick is the person's decision.
 */

export type ConnectionCoverageProps = {
  items: readonly ConnectionItem[];
  /** Narrows the provider list to one job. */
  onShowJob: (kind: ProviderKind) => void;
};

export function ConnectionCoverage({ items, onShowJob }: ConnectionCoverageProps) {
  const { needs, coveredCount, isComplete } = callNeeds(items);
  const firstMissing = needs.find((need) => !need.isCovered);

  return (
    <Card as="section" padding="md" aria-labelledby="connections-coverage">
      <Row gap="md" justify="between" align="center">
        <Stack gap="sm" className="min-w-0">
          <Heading level={2} size="sm" id="connections-coverage">
            {isComplete
              ? `All ${needs.length} jobs a call needs are covered`
              : `${coveredCount} of ${needs.length} jobs a call needs are covered`}
          </Heading>
          <Row as="ul" gap="lg" align="center" className="list-none m-0 p-0">
            {needs.map((need) => (
              <Row as="li" key={need.kind} gap="none">
                <Status tone={need.isCovered ? "success" : "warning"} size="sm">
                  {need.isCovered
                    ? layerFor(need.kind).short
                    : `${layerFor(need.kind).short} missing`}
                </Status>
              </Row>
            ))}
          </Row>
          {coveredCount === 0 ? (
            <Text size="xs" tone="subtle">
              OpenAI covers the model, listening and voice, so OpenAI and Twilio are enough to place
              a call.
            </Text>
          ) : null}
        </Stack>
        {firstMissing === undefined ? null : (
          <Button
            size="sm"
            variant="primary"
            onClick={() => onShowJob(firstMissing.kind)}
            className="shrink-0"
          >
            {firstMissing.connect}
          </Button>
        )}
      </Row>
    </Card>
  );
}
