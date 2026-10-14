/**
 * A name nobody in the workspace is using yet, based on `Name (copy)`.
 *
 * Pure: the caller makes one query for every name starting with the stem, rather than a
 * lookup per attempt. A loop of awaits against Postgres on a request the user is watching
 * costs a round trip per collision, and the answer is already in the first result set.
 */
export function pickCopyName(
  baseName: string,
  takenNames: ReadonlySet<string>,
  now: number,
): string {
  // Trimmed so the suffix still fits the 100-character cap on a long name.
  const stem = copyNameStem(baseName);

  const first = `${stem} (copy)`;
  if (!takenNames.has(first)) {
    return first;
  }

  // Bounded rather than open-ended: past a couple of dozen copies of one agent the
  // user has a different problem, and an unbounded search is a way to hang a
  // request rather than a way to succeed.
  for (let attempt = 2; attempt <= 25; attempt += 1) {
    const candidate = `${stem} (copy ${attempt})`;
    if (!takenNames.has(candidate)) {
      return candidate;
    }
  }

  return `${stem} (copy ${now})`;
}

/** The part of the name every copy starts with, which is what the caller queries by. */
export function copyNameStem(baseName: string): string {
  return baseName.slice(0, 80);
}
