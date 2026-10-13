"use client";

import { Stack, TranscriptTurn, type TranscriptTurnProps } from "@voxai/ui";
import { useCallPlayback, useIsPlayheadWithin } from "./CallPlayback";

/**
 * One transcript turn that follows the recording.
 *
 * The transcript itself is rendered on the server, and this is the small client
 * boundary around each turn: it marks the turn under the playhead and gives it a
 * "play from here" control. Everything else about the turn, including the
 * annotations beneath it, arrives as server-rendered `children` and never crosses
 * into the browser bundle.
 *
 * With no recording on the page there is no playback context, and this renders the
 * turn exactly as the server would have: no ring, no control.
 */

export type PlaybackTurnProps = {
  turn: Omit<TranscriptTurnProps, "active" | "onPlayFromHere">;
  /** Where the turn starts and ends, in milliseconds from the start of the call. */
  startMs: number;
  endMs: number;
  /** The annotations under the turn: latency stages, tool calls, confidence. */
  children?: React.ReactNode;
};

export function PlaybackTurn({ turn, startMs, endMs, children }: PlaybackTurnProps) {
  const playback = useCallPlayback();
  const isActive = useIsPlayheadWithin(playback, startMs, endMs);

  const turnProps: TranscriptTurnProps = { ...turn, active: isActive };
  if (playback !== null) {
    turnProps.onPlayFromHere = () => playback.seek(startMs / 1000);
  }

  return (
    <Stack gap="xs">
      <TranscriptTurn {...turnProps} />
      {children}
    </Stack>
  );
}
