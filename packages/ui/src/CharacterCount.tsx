import { cn } from "./cn";

/**
 * "412 / 1000", under a text field that has a ceiling.
 *
 * Right-aligned under the field, where it reads as metadata about the box above rather
 * than as a label for something below. Tabular figures so the count does not jitter the
 * layout as digits change width while typing. Polite rather than assertive: the count
 * updates on every keystroke, and an assertive region would interrupt constantly. The
 * colour changes at the ceiling, which is worth more than quiet grey.
 */

export type CharacterCountProps = {
  count: number;
  max: number;
};

export function CharacterCount({ count, max }: CharacterCountProps) {
  return (
    <span
      aria-live="polite"
      className={cn(
        "self-end mt-1 text-caption tabular-nums",
        count >= max ? "text-danger-foreground" : "text-subtle-foreground",
      )}
    >
      {count} / {max}
    </span>
  );
}
