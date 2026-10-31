/**
 * What the agent will say first on a call, with the details typed on the New call form
 * filled in.
 *
 * Mirrors `fillVariables` in the engine's `conversation/prompt.ts`, which fills the same
 * `{name}` placeholders in the same welcome message when the call connects. It is copied
 * rather than imported because the web app does not depend on the engine, and it is short
 * enough that the two stay easy to compare. If the engine's rule changes, change this
 * with it, or the preview will say something the call does not.
 */
export function previewOpeningLine(
  welcomeMessage: string,
  details: readonly { readonly name: string; readonly value: string }[],
): string {
  const variables = new Map(
    details
      .map((detail) => [detail.name.trim(), detail.value.trim()] as const)
      .filter(([name, value]) => name !== "" && value !== ""),
  );
  // Single pass, like the engine's: a value that contains `{other}` must not introduce a
  // placeholder that is then filled. An unknown placeholder stays as written, because that
  // is what the caller would hear.
  return welcomeMessage.replace(
    /\{([A-Za-z_][A-Za-z0-9_]*)\}/g,
    (whole, name: string) => variables.get(name) ?? whole,
  );
}
