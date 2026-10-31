import { Card, Heading, Stack, Text } from "@voxai/ui";

/** A titled card around one chart or breakdown. */
export function ChartPanel({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <Stack gap="lg">
        <Stack gap="xs">
          <Heading level={2} size="lg">
            {title}
          </Heading>
          <Text size="sm" tone="muted">
            {description}
          </Text>
        </Stack>
        {children}
      </Stack>
    </Card>
  );
}
