import { Text, type TextSize, type TextTone } from "@voxai/ui";
import { formatPhoneNumber } from "../lib/format";

/**
 * A phone number, set the one way a number is set in this product: grouped for
 * reading, in the mono face with tabular figures.
 *
 * A component rather than a call to `formatPhoneNumber` at each site, because the
 * formatting and the typeface have to stay together. A number grouped but set in the
 * body face, or set in mono but left as fourteen unbroken digits, is the
 * inconsistency this exists to end.
 *
 * Renders `fallback` when there is no number, which is the caller's to word: a
 * browser call has no number on either end and says so, while a missing one on a
 * phone call is an em dash.
 */

export type PhoneNumberProps = {
  /** The number as stored, normally E.164. */
  value: string | null;
  /** Shown when there is no number. */
  fallback?: string;
  size?: TextSize;
  tone?: TextTone;
};

export function PhoneNumber({ value, fallback = "—", size = "sm", tone }: PhoneNumberProps) {
  const formatted = formatPhoneNumber(value);

  if (formatted === null) {
    return (
      <Text as="span" size={size} tone="subtle">
        {fallback}
      </Text>
    );
  }

  return (
    <Text as="span" size={size} mono {...(tone === undefined ? {} : { tone })}>
      {formatted}
    </Text>
  );
}
