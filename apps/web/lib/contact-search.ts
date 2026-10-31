import { ilike, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { likePattern } from "./like-pattern";

/**
 * Whether a contact matches a search box: the number, or the value in any column.
 *
 * "Pune" finds a contact whose city is Pune. Only the values are matched: casting the
 * `variables` object to text would also match its keys, and a search for "name" would then
 * match every row. Shared by the campaign page and the contact list page, which search
 * the same shape of row in two tables.
 */
export function contactSearchCondition(
  columns: { readonly toNumber: AnyColumn; readonly variables: AnyColumn },
  search: string,
): SQL | undefined {
  if (search === "") return undefined;
  const pattern = likePattern(search);
  return or(
    ilike(columns.toNumber, pattern),
    sql`exists (select 1 from jsonb_each_text(${columns.variables}) as cell where cell.value ilike ${pattern})`,
  );
}
