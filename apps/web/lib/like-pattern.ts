/**
 * A search term as a `LIKE` pattern that matches it anywhere in the text.
 *
 * `LIKE` treats `%` and `_` as wildcards, so a search for "50%" would match every row
 * that has a 50 in it unless the characters are escaped first.
 */
export function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

type RawParams = Readonly<Record<string, string | string[] | undefined>>;

/**
 * The `?q=` text of a list page: trimmed, capped, and empty when absent.
 *
 * A repeated `?q=a&q=b` takes the first, and a hand-edited address never throws.
 */
export function parseSearchText(params: RawParams): string {
  const value = params["q"];
  const single = Array.isArray(value) ? value[0] : value;
  return (single ?? "").trim().slice(0, 100);
}
