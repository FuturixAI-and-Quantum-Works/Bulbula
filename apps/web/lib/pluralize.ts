/** "1 agent", "3 agents". Regular plurals only: every noun passed in takes an "s". */
export function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
