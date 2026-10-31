import { fillVariables } from "@voxai/core";

/**
 * What the agent will say first on a call, with the details typed on the New call form
 * filled in.
 *
 * Fills the welcome message with the engine's own `fillVariables`, from `@voxai/core`, so the
 * preview says what the call will. A detail needs a name and a value to count, as it does when
 * the call is placed.
 */
export function previewOpeningLine(
  welcomeMessage: string,
  details: readonly { readonly name: string; readonly value: string }[],
): string {
  const variables = Object.fromEntries(
    details
      .map((detail) => [detail.name.trim(), detail.value.trim()] as const)
      .filter(([name, value]) => name !== "" && value !== ""),
  );
  return fillVariables(welcomeMessage, variables);
}
