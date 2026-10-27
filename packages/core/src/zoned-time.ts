/**
 * A wall-clock time in a named zone as an instant: "27 Oct, 17:00 in Asia/Kolkata".
 *
 * A `datetime-local` input gives a time with no zone, and the browser would read it in the
 * viewer's own zone, which is not necessarily the workspace's. Someone in Dubai scheduling
 * a call for 5pm in a workspace set to India means 5pm India time. So the offset is the
 * zone's at that moment, found by formatting a first guess in the zone and correcting by
 * the difference; a second pass settles the hour either side of a daylight-saving change.
 *
 * Null for input that is not `YYYY-MM-DDTHH:MM`, or a zone the runtime does not know.
 */
export function zonedLocalToUtc(local: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (match === null) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined
  ) {
    return null;
  }
  const wanted = Date.UTC(year, month - 1, day, hour, minute);

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return null;
  }

  /** The zone's wall clock at `instant`, read back as if it were UTC. */
  const wallClock = (instant: number): number => {
    const parts = new Map(
      formatter.formatToParts(new Date(instant)).map((part) => [part.type, Number(part.value)]),
    );
    return Date.UTC(
      parts.get("year") ?? 0,
      (parts.get("month") ?? 1) - 1,
      parts.get("day") ?? 1,
      parts.get("hour") ?? 0,
      parts.get("minute") ?? 0,
    );
  };

  let guess = wanted;
  for (let pass = 0; pass < 2; pass += 1) {
    guess += wanted - wallClock(guess);
  }
  return new Date(guess);
}

/** An instant as the `YYYY-MM-DDTHH:MM` a `datetime-local` input shows, in a named zone. */
export function utcToZonedLocal(instant: Date, timeZone: string): string {
  const parts = new Map(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}T${parts.get("hour")}:${parts.get("minute")}`;
}
