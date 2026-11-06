import { PauseIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { Spinner } from "./Spinner";

/**
 * The round control that starts, pauses and resumes one piece of audio.
 *
 * The same four states everywhere a sample can be heard. The glyph says which one it is
 * (a triangle, two bars, a spinner) and so does the accessible name, so the saffron fill
 * on a voice that is playing is never the only signal. While the audio is being made the
 * control stays focusable and says it is busy, rather than dropping out of the tab order
 * under someone's finger.
 *
 * Built from `IconButton`, so the hit area is the full 44 pixels at every size.
 */

export type PlayButtonState = "idle" | "loading" | "playing" | "paused";

export type PlayButtonProps = {
  state: PlayButtonState;
  /** What the audio is, for the accessible name: "Rachel" gives "Play Rachel". */
  subject: string;
  onPress: () => void;
  size?: "sm" | "md" | "lg";
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

/** The accessible name for each state. A loading control says what is happening to it. */
function nameFor(state: PlayButtonState, subject: string): string {
  switch (state) {
    case "idle":
      return `Play ${subject}`;
    case "paused":
      return `Resume ${subject}`;
    case "playing":
      return `Pause ${subject}`;
    case "loading":
      return `Generating ${subject}`;
  }
}

export function PlayButton({ state, subject, onPress, size = "md", className }: PlayButtonProps) {
  const isLoading = state === "loading";
  return (
    <IconButton
      label={nameFor(state, subject)}
      size={size}
      variant={state === "idle" ? "secondary" : "voice"}
      loading={isLoading}
      onClick={isLoading ? undefined : onPress}
      icon={
        isLoading ? (
          <Spinner size="sm" decorative />
        ) : (
          <Icon icon={state === "playing" ? PauseIcon : PlayIcon} size="sm" />
        )
      }
      className={cn(className)}
    />
  );
}
