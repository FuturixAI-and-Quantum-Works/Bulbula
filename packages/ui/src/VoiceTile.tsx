import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";

/**
 * One voice as a card in a short row of suggestions: a face, a play control in the corner,
 * and the name and detail below.
 *
 * `VoiceRow` is the same idea for a long list. A tile suits four to six choices on a page
 * where a person is deciding at a glance. Pressing the card picks the voice, and the play
 * control in the corner only plays it. They are siblings, never nested.
 *
 * The pick is told by a thicker ink border and a tick beside the name. The voice that is
 * speaking has the saffron wash and the `status` line, which should be a word.
 *
 * Renders an `li`, so it belongs inside a `ul`.
 */

export type VoiceTileProps = {
  name: string;
  /** One line under the name: gender, a use. */
  detail: string;
  /** The voice's face, usually a `VoiceAvatar`. */
  avatar: React.ReactNode;
  /** This is the voice that will be used. */
  selected: boolean;
  /** This voice is speaking, or paused partway. */
  active?: boolean;
  onSelect: () => void;
  /** Replaces the detail line while the voice is speaking: bars and "Playing". */
  status?: React.ReactNode;
  /** The play control, placed in the card's corner. */
  action: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function VoiceTile({
  name,
  detail,
  avatar,
  selected,
  active = false,
  onSelect,
  status,
  action,
  className,
}: VoiceTileProps) {
  return (
    <li className={cn("relative min-w-0", className)}>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "flex h-full w-full min-w-0 cursor-pointer flex-col items-start gap-3",
          "rounded-lg border p-3 text-start",
          "transition-[background-color,border-color] duration-instant ease-out",
          "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          active ? "border-voice-border bg-voice-subtle" : "bg-surface hover:bg-surface-hover",
          selected && !active && "border-accent ring-1 ring-accent",
          selected && active && "ring-1 ring-accent",
          !selected && !active && "border-border-default",
        )}
      >
        {avatar}
        <span className="flex w-full min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-sans text-body-strong text-foreground">{name}</span>
            {selected ? (
              <span
                aria-hidden="true"
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-pill bg-accent-solid text-on-accent"
              >
                <Icon icon={Tick02Icon} size="xs" />
              </span>
            ) : null}
          </span>
          {status ?? (
            <span className="truncate font-sans text-caption text-subtle-foreground">{detail}</span>
          )}
        </span>
      </button>
      <span className="absolute end-2 top-2">{action}</span>
    </li>
  );
}
