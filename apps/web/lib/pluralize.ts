import { formatCount } from "./format";

/**
 * "1 agent", "3 agents", "1,204 passages". Regular plurals only: every noun passed in
 * takes an "s". The count has thousands separators, so a large one stays legible.
 */
export function pluralize(count: number, noun: string): string {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
}
