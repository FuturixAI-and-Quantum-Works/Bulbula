import { cn } from "./cn";
import { Heading } from "./Heading";
import { Stack } from "./Stack";
import { Text } from "./Text";

/**
 * The panel for one destructive action at the foot of a settings page: a red eyebrow, a
 * plain title, what will be lost, and the confirmation.
 *
 * The surface stays the card's own and only the hairline turns red. A red fill would make
 * the panel the loudest thing on a page whose job is ordinary settings, and the action it
 * holds is rare. The eyebrow carries the warning in words, so the red edge is never the
 * only channel.
 */

export type DangerZoneProps = {
  /** The action, as a short phrase: "Delete this workspace". */
  title: string;
  /** What it removes, and what cannot be recovered. */
  description: string;
  /** The confirmation controls. */
  children: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function DangerZone({ title, description, children, className }: DangerZoneProps) {
  return (
    <section
      aria-label={title}
      className={cn(
        "min-w-0 rounded-xl border border-danger-border bg-surface p-6",
        className,
      )}
    >
      <Stack gap="md">
        <Stack gap="xs">
          <Text eyebrow size="xs" tone="danger">
            Danger zone
          </Text>
          <Heading level={2} size="lg">
            {title}
          </Heading>
          <Text size="sm" tone="muted">
            {description}
          </Text>
        </Stack>
        {children}
      </Stack>
    </section>
  );
}
