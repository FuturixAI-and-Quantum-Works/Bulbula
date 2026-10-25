import type { AgentTemplate } from "../../lib/agent-templates";

/** What a template turns on, in a few words each, for its card and its preview. */
export function templateTags(template: AgentTemplate): string[] {
  const tags: string[] = [];
  if (template.suggestions.transfer) tags.push("Transfers calls");
  if (template.suggestions.calendar) tags.push("Books appointments");
  if (template.suggestions.webSearch) tags.push("Searches the web");
  return tags;
}
