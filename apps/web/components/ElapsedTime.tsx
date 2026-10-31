"use client";

import { useEffect, useState } from "react";
import { Text } from "@voxai/ui";
import { formatDuration, spokenDuration } from "../lib/format";

/**
 * A running clock for a call in progress: "3:42", counting up each second.
 *
 * Takes `asOf`, the server's own clock at render, as the starting reading. Reading
 * `Date.now()` during the first render would differ between the server and the
 * browser, and React reports that as a hydration mismatch. So the first paint is
 * the server's number, and the interval takes over from there.
 */

export type ElapsedTimeProps = {
  /** When the call connected, as an ISO timestamp. */
  since: string;
  /** The server's clock when this was rendered, as an ISO timestamp. */
  asOf: string;
  /**
   * `sm` is a clock in a table row, in the mono face. `figure` is the headline clock of the
   * live call screen, in the display face.
   */
  size?: "sm" | "figure";
  /** Teal for the clock of a call in progress. */
  tone?: "default" | "live";
};

const TICK_MS = 1000;

function secondsBetween(from: string, to: number): number {
  return Math.max(Math.floor((to - new Date(from).getTime()) / 1000), 0);
}

export function ElapsedTime({ since, asOf, size = "sm", tone = "default" }: ElapsedTimeProps) {
  const [now, setNow] = useState(() => new Date(asOf).getTime());

  useEffect(() => {
    // Catches up to the real clock on mount, then ticks.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const seconds = secondsBetween(since, now);

  return (
    <Text
      as="span"
      size={size}
      // Tabular figures either way: a clock that changes width every second jitters.
      tabular
      mono={size === "sm"}
      tone={tone}
      title={spokenDuration(seconds)}
    >
      {formatDuration(seconds)}
    </Text>
  );
}
