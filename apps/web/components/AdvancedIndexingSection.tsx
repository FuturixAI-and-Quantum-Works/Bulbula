import { Card, Disclosure, Stack, Text } from "@voxai/ui";

export type AdvancedIndexingSectionProps = {
  children: React.ReactNode;
};

/** A collapsed card for settings most people never change. */
export function AdvancedIndexingSection({ children }: AdvancedIndexingSectionProps) {
  return (
    <Card padding="md">
      <Disclosure label="Advanced indexing" meta="Embedding service">
        <Stack gap="lg">
          <Text size="sm" tone="muted">
            The embedding service that turns this base&apos;s text into searchable passages.
          </Text>
          {children}
        </Stack>
      </Disclosure>
    </Card>
  );
}
