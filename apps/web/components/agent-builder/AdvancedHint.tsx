import { Button, Callout } from "@voxai/ui";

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
    <Callout
      tone="info"
      title="Set for you"
      action={
        onShow === undefined ? undefined : (
          <Button variant="secondary" size="sm" onClick={onShow}>
            Show advanced settings
          </Button>
        )
      }
    >
      {children} Turn on advanced settings to change them.
    </Callout>
  );
}
