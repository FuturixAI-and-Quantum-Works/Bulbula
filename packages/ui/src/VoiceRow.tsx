import { Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Icon } from "./Icon";

/**
 * One voice in a list: a face, a name, a line of detail, and the control that plays it.
 *
 * Choosing and hearing are two different presses. The name and face are one button that
 * picks the voice, with `aria-pressed` carrying whether it is the pick, and the trailing
 * `action` plays it. They are siblings and never nested, because a button inside a button
 * is invalid and a screen reader reads it as one.
 *
 * Three states, each told apart by more than colour. The pick has a thicker ink border and
 * a tick. The voice that is speaking has the saffron wash and whatever `status` the caller
 * puts beside the play control, which should be a word. `children` is the room under the
 * row that only the speaking voice uses, for a scrub bar.
 *
 * Renders an `li`, so it belongs inside a `ul`.
 */

export type VoiceRowProps = {
  name: string;
  /** One line under the name: language, gender. */
  detail: string;
  /** The voice's face, usually a `VoiceAvatar`. */
  avatar: React.ReactNode;
  /** This is the voice that will be used. */
  selected: boolean;
  /** This voice is speaking, or paused partway. */
  active?: boolean;
  onSelect: () => void;
  /** A word or mark beside the play control: "Playing". */
  status?: React.ReactNode;
  /** The play control. */
  action: React.ReactNode;
  /** Room under the row, shown only while it has something to hold. */
  children?: React.ReactNode;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function VoiceRow({
  name,
  detail,
  avatar,
  selected,
  active = false,
  onSelect,
  status,
  action,
  children,
  className,
}: VoiceRowProps) {
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-lg border px-4 py-2",
        "transition-[background-color,border-color] duration-instant ease-out",
        active ? "border-voice-border bg-voice-subtle" : "bg-surface hover:bg-surface-hover",
        selected && !active && "border-accent ring-1 ring-accent",
        !selected && !active && "border-border-default",
        selected && active && "ring-1 ring-accent",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          aria-pressed={selected}
          onClick={onSelect}
          className={cn(
            "flex min-h-touch min-w-0 flex-1 cursor-pointer items-center gap-3",
            "rounded-sm bg-transparent p-0 text-start",
            "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          )}
        >
          {avatar}
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-sans text-body-strong text-foreground">{name}</span>
            <span className="truncate font-sans text-caption text-subtle-foreground">{detail}</span>
          </span>
        </button>
        {selected ? (
          <span
            aria-hidden="true"
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-pill bg-accent-solid text-on-accent"
          >
            <Icon icon={Tick02Icon} size="xs" />
          </span>
        ) : null}
        {status}
        {action}
      </div>
      {children}
    </li>
  );
}
