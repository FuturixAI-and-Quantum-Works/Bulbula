import { Callout } from "@voxai/ui";

/**
 * Where the builder has folded settings away until advanced settings are on: says
 * what is set and how to change it, so a business user is never left wondering
 * whether a choice was made for them.
 */
export function AdvancedHint({ children }: { readonly children: React.ReactNode }) {
  return (
    <Callout tone="info" title="Set for you">
      {children}
    </Callout>
  );
}
