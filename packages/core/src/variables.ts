/**
 * Filling `{variable}` placeholders in a prompt or a welcome message.
 *
 * Shared because two runtimes must agree on it: the engine fills the welcome message when a
 * call connects, and the dashboard's New call screen previews that same line before the call is
 * placed. A second copy in the web app would preview something the call does not say.
 */
export function fillVariables(
  template: string,
  variables: Readonly<Record<string, string>>,
): string {
  // Single-pass, same as the tool templater: a variable whose value contains `{other}`
  // must not introduce a placeholder that a later pass then fills.
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name: string) => {
    // Own keys only: `{constructor}` or `{toString}` must stay as written rather than
    // reach into `Object.prototype` and be spoken as a function's source.
    const value = Object.hasOwn(variables, name) ? variables[name] : undefined;
    // An unknown placeholder is left standing rather than blanked. A greeting reading
    // "Hello {firstName}" is obviously broken to whoever hears it, where "Hello " sounds
    // like a bug we chose not to notice.
    return value ?? whole;
  });
}
