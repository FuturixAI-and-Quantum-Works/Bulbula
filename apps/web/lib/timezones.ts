import { isValidTimezone } from "@voxai/core";

/**
 * IANA timezone names, spelled the way the registry spells them today.
 *
 * `Intl.supportedValuesOf("timeZone")` and a browser's own zone both report the
 * names their ICU build was frozen with, so the same city appears as `Asia/Calcutta`
 * on one machine and `Asia/Kolkata` on another. A workspace page showing one
 * spelling while onboarding stored the other reads as two different zones. Every
 * zone the app shows or stores goes through `canonicalTimezone` so there is one.
 *
 * Only renames the registry has made are listed. A name not here is already
 * canonical or has no rename to apply.
 */
const RENAMED_ZONES = new Map([
  ["Africa/Asmera", "Africa/Asmara"],
  ["America/Buenos_Aires", "America/Argentina/Buenos_Aires"],
  ["America/Catamarca", "America/Argentina/Catamarca"],
  ["America/Cordoba", "America/Argentina/Cordoba"],
  ["America/Godthab", "America/Nuuk"],
  ["America/Indianapolis", "America/Indiana/Indianapolis"],
  ["America/Jujuy", "America/Argentina/Jujuy"],
  ["America/Louisville", "America/Kentucky/Louisville"],
  ["America/Mendoza", "America/Argentina/Mendoza"],
  ["Asia/Calcutta", "Asia/Kolkata"],
  ["Asia/Katmandu", "Asia/Kathmandu"],
  ["Asia/Rangoon", "Asia/Yangon"],
  ["Asia/Saigon", "Asia/Ho_Chi_Minh"],
  ["Atlantic/Faeroe", "Atlantic/Faroe"],
  ["Europe/Kiev", "Europe/Kyiv"],
  ["Pacific/Ponape", "Pacific/Pohnpei"],
  ["Pacific/Truk", "Pacific/Chuuk"],
]);

/**
 * The current registry name for a zone, or the input unchanged.
 *
 * A rename is applied only when this runtime accepts the new name, so an old ICU
 * that has not heard of `Asia/Kolkata` keeps working with the name it knows rather
 * than being handed one it rejects.
 */
export function canonicalTimezone(zone: string): string {
  const renamed = RENAMED_ZONES.get(zone);
  if (renamed !== undefined && isValidTimezone(renamed)) {
    return renamed;
  }
  return zone;
}

/**
 * The zones to offer in a picker: `UTC` first, then every region zone by its
 * canonical name, sorted and de-duplicated.
 *
 * `UTC` is prepended because `supportedValuesOf` omits it, while it is the column's
 * default and a fair answer for a distributed team. `extra` carries a zone the
 * caller already holds, such as a stored value, so the select never silently shows
 * its first option as though that were the saved one.
 */
export function timezoneOptions(extra?: string): readonly string[] {
  const zones = new Set(Intl.supportedValuesOf("timeZone").map(canonicalTimezone));
  zones.delete("UTC");
  if (extra !== undefined && extra !== "UTC") {
    zones.add(canonicalTimezone(extra));
  }
  return ["UTC", ...[...zones].toSorted((left, right) => left.localeCompare(right))];
}
