import { z } from "zod";

/**
 * Whether a thrown database error is a unique violation, optionally on one named index.
 *
 * Walks the cause chain because Drizzle wraps every driver error in a
 * `DrizzleQueryError` whose `cause` is the `pg` error. Checking only the top-level error
 * never matches. Naming the index keeps a violation on some other unique index from being
 * reported as, say, "that name is taken".
 */
const UNIQUE_VIOLATION = "23505";
const driverErrorSchema = z.object({ code: z.string(), constraint: z.string().optional() });

export function isUniqueViolation(cause: unknown, constraint?: string): boolean {
  let current: unknown = cause;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    const parsed = driverErrorSchema.safeParse(current);
    if (
      parsed.success &&
      parsed.data.code === UNIQUE_VIOLATION &&
      (constraint === undefined || parsed.data.constraint === constraint)
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}
