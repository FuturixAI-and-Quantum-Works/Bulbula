import { Button, Row, Text } from "@voxai/ui";

/**
 * Where the builder has folded settings away until advanced settings are on: says
 * what is set and how to change it, so a business user is never left wondering
 * whether a choice was made for them.
 *
 * With `onShow` it carries the switch itself, so someone who landed here from the rail
 * does not have to scroll back to the top of the page to find it.
 */
export function AdvancedHint({
  children,
  onShow,
}: {
  readonly children: React.ReactNode;
  readonly onShow?: () => void;
}) {
  return (
    <Row gap="md" align="center" justify="between" stackOnMobile>
      <Text size="sm" tone="muted">
        {children}
      </Text>
      {onShow === undefined ? null : (
        <Button variant="secondary" size="sm" onClick={onShow}>
          Show advanced settings
        </Button>
      )}
    </Row>
  );
}
