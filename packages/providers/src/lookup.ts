/**
 * Reads a map entry by a key that arrived as a string, such as a provider id from a
 * stored agent config. Undefined for a key the map does not own, including inherited
 * names like `toString`, so an unknown id surfaces as "not supported" rather than a crash.
 */
export function ownEntry<Entries extends Readonly<Record<string, unknown>>>(
  entries: Entries,
  key: string,
): Entries[keyof Entries] | undefined {
  if (!Object.hasOwn(entries, key)) return undefined;
  // SAFETY: `Object.hasOwn` just established that `key` is one of this object's own
  // keys, which is exactly the set `keyof Entries` enumerates for an object literal
  // map. The assertion narrows the index type; it does not assume a value is present.
  return entries[key as keyof Entries];
}
