"use client";

import { useEffect, useState } from "react";
import { Clock01Icon } from "@hugeicons/core-free-icons";
import { Card, Icon, Row, Text } from "@voxai/ui";

/**
 * What time it is in a timezone right now, beside the timezone setting.
 *
 * A zone name does not say whether it is the zone people mean. "It is 14:05 in this zone
 * now" does: someone in Mumbai reads 14:05, sees it matches the clock on the wall, and
 * knows a calling window of 9:00 to 18:00 means those hours where they are.
 *
 * The time is read in the browser after it loads, not on the server. A server-rendered
 * minute would be a minute old by the time the page arrives and would not match the first
 * client render.
 */

/** The time in a zone as "14:05", or null for a name the browser does not know. */
function timeIn(timezone: string, now: Date): string | null {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(now);
  } catch {
    return null;
  }
}

export type ZoneClockProps = {
  timezone: string;
};

export function ZoneClock({ timezone }: ZoneClockProps) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(timer);
  }, []);

  const time = now === null ? null : timeIn(timezone, now);

  return (
    <Card variant="sunken" padding="sm">
      <Row gap="md" align="center" wrap={false}>
        <Text as="span" tone="muted">
          <Icon icon={Clock01Icon} size="sm" />
        </Text>
        <Text size="sm" tone="muted">
          It is{" "}
          <Text as="span" size="data" mono tone="default">
            {time ?? "--:--"}
          </Text>{" "}
          in this zone now. A window of 9:00 to 18:00 means those hours here.
        </Text>
      </Row>
    </Card>
  );
}
