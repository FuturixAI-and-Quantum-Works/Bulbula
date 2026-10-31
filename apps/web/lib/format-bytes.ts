const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/**
 * A byte count as a person reads it: "3.2 MB", "412 KB", "0 B".
 *
 * Decimal steps (1,000), which is what file managers and upload limits print, so a
 * 5 MB limit and a 5 MB file mean the same thing. One decimal under ten of a unit and
 * none above, because "412.7 KB" claims a precision nobody needs.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";

  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }

  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}
