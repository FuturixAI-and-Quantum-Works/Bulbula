import { Alert02Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { Badge, ButtonLink, Card, Grid, Heading, Icon, Row, Stack, Text } from "@voxai/ui";
import { callNeeds, joinNames, type ConnectionItem } from "../lib/connections";
import { ConnectionLayerIcon } from "./ConnectionLayerIcon";

/**
 * "What a call needs": the four jobs every call depends on, one tile each, and one line
 * saying how many are covered and what is stuck.
 *
 * A tile says "connected", not "working": a key nobody has tested still covers its job,
 * and the row for it says it is untested. The job with no provider is the only tile that
 * asks for anything, and its button jumps to that job's card.
 */

export type ConnectionNeedsProps = {
  items: readonly ConnectionItem[];
};

export function ConnectionNeeds({ items }: ConnectionNeedsProps) {
  const { needs, lead, rest } = callNeeds(items);

  return (
    <Stack as="section" gap="lg" aria-labelledby="connections-needs">
      <Stack gap="xs">
        <Heading level={2} size="lg" id="connections-needs">
          What a call needs
        </Heading>
        <Text size="sm" tone="muted">
          <Text as="span" size="sm" weight="medium">
            {lead}
          </Text>
          {rest === "" ? "" : ` ${rest}`}
        </Text>
      </Stack>

      <Grid
        as="ul"
        columns="sm"
        gap="lg"
        className="list-none m-0 p-0"
        aria-label="The four jobs every call needs"
      >
        {needs.map((need) => (
          <Card
            as="li"
            key={need.kind}
            padding="md"
            tone={need.isCovered ? "default" : "attention"}
          >
            <Stack gap="md" align="start">
              <Row gap="md" align="start" wrap={false}>
                <ConnectionLayerIcon
                  kind={need.kind}
                  tone={need.isCovered ? "neutral" : "warning"}
                />
                <Stack gap="none" className="min-w-0">
                  <Text size="sm" weight="semibold">
                    {need.job}
                  </Text>
                  <Text size="xs" tone={need.isCovered ? "subtle" : "warning"}>
                    {need.isCovered ? joinNames(need.connectedNames) : "None connected"}
                  </Text>
                </Stack>
              </Row>

              {need.isCovered ? (
                <Badge tone="success" startIcon={<Icon icon={CheckmarkCircle02Icon} />}>
                  Connected
                </Badge>
              ) : (
                <>
                  <Badge tone="warning" startIcon={<Icon icon={Alert02Icon} />}>
                    Needs a provider
                  </Badge>
                  <ButtonLink href={`#job-${need.kind}`} size="sm" variant="primary">
                    {need.connect}
                  </ButtonLink>
                </>
              )}
            </Stack>
          </Card>
        ))}
      </Grid>
    </Stack>
  );
}
