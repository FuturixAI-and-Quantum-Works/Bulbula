"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "../cn";
import { VisuallyHidden } from "../VisuallyHidden";

/**
 * A telephone keypad for sending DTMF tones during a call.
 *
 * ## Why typing works, and why it is scoped
 *
 * Anyone navigating an IVR types the digits; they do not aim a mouse at twelve
 * targets. So a keypress anywhere inside the keypad presses the matching key.
 *
 * The listener is on the keypad, not on the window. A global handler would mean
 * that typing a phone number into a field elsewhere on the page silently emitted
 * tones into the live call, which is the kind of bug that transfers a customer to
 * the wrong department. Scoping it to the keypad's own subtree means the keys
 * respond exactly when the user has focused the keypad and not otherwise.
 *
 * A keyboard press gets the same visible flash as a mouse press. Without it the
 * only feedback for a typed digit is a tone the user may not hear over the call,
 * leaving them unsure whether the key registered.
 */

/**
 * How long the press flash lasts, in milliseconds.
 *
 * Long enough to see on a key the pointer is not over, short enough that fast
 * typing does not queue up a backlog of flashes. Not a duration token because this
 * is a timer rather than a transition; the two are different things and the motion
 * scale is calibrated for the latter.
 */
const PRESS_FLASH_MS = 180;

export type DtmfKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "*" | "#";

/**
 * The keys in layout order, each with its letter group and the name a screen
 * reader should announce. `*` and `#` need spelled-out names: a screen reader reads
 * the bare characters as "star" or "number sign" inconsistently, and the user needs
 * to know which key they are on.
 */
const keypadLayout = [
  { key: "1", letters: "", name: "1" },
  { key: "2", letters: "ABC", name: "2" },
  { key: "3", letters: "DEF", name: "3" },
  { key: "4", letters: "GHI", name: "4" },
  { key: "5", letters: "JKL", name: "5" },
  { key: "6", letters: "MNO", name: "6" },
  { key: "7", letters: "PQRS", name: "7" },
  { key: "8", letters: "TUV", name: "8" },
  { key: "9", letters: "WXYZ", name: "9" },
  { key: "*", letters: "", name: "Star" },
  { key: "0", letters: "", name: "0" },
  { key: "#", letters: "", name: "Pound" },
] satisfies readonly { key: DtmfKey; letters: string; name: string }[];

/** Every key that exists, for validating a typed character. */
const validKeys = new Set<string>(keypadLayout.map((entry) => entry.key));

/**
 * Narrows a typed character to a key. Returns `null` for anything else, so a stray
 * letter or an arrow key falls through to the browser.
 */
function toDtmfKey(character: string): DtmfKey | null {
  if (!validKeys.has(character)) return null;
  // SAFETY: `validKeys` is built from `keypadLayout`, whose `key` field is
  // constrained to `DtmfKey` by the `satisfies` above, so membership in the set is
  // exactly membership in the union.
  return character as DtmfKey;
}

/**
 * One key.
 *
 * The full touch minimum on both axes as a real box rather than an extended hit
 * area: a keypad is pressed repeatedly and in a hurry, so the visible key should be
 * the whole target. Slightly wider than tall keeps a four-row column compact on a
 * phone, and at that ratio the pill reads as the oval of a telephone key. Shaded like
 * a secondary button, and pressing it moves it down 1px.
 */
const KEY = [
  "inline-flex flex-col items-center justify-center gap-0 p-0",
  "min-w-touch min-h-touch aspect-[1.2]",
  "rounded-pill bg-accent-subtle text-accent-foreground shadow-button-secondary",
  "cursor-pointer select-none [-webkit-tap-highlight-color:transparent]",
  "not-disabled:hover:bg-accent-subtle-hover",
  "not-disabled:active:translate-y-px not-disabled:active:bg-surface-active",
  "disabled:cursor-not-allowed disabled:bg-surface-active disabled:text-disabled-foreground disabled:shadow-none",
  // `translate`, not `transform`: Tailwind 4 writes `translate-y-px` as the separate
  // `translate` property, which a `transform` transition does not cover.
  "transition-[background-color,translate] duration-fast ease-out",
  "motion-reduce:transition-none",
  "outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
];

/**
 * The flash shown for a keyboard press, matching what `:active` does for a pointer
 * press. Reduced motion keeps the color change and drops the 1px move, so the
 * feedback survives without the movement.
 */
const KEY_PRESSED = "bg-surface-active translate-y-px motion-reduce:translate-y-0";

export type DtmfKeypadProps = {
  /** Called with the key that was pressed, by pointer or by keyboard. */
  onPress: (key: DtmfKey) => void;
  /** Blocks every key, for a call that is not connected yet. */
  disabled?: boolean;
  /**
   * Accessible name for the group. Defaults to "Keypad". Name it per call if a
   * screen can show more than one.
   */
  label?: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function DtmfKeypad({
  onPress,
  disabled = false,
  label = "Keypad",
  className,
}: DtmfKeypadProps) {
  /** Which key is flashing, for keyboard-driven presses. */
  const [pressedKey, setPressedKey] = useState<DtmfKey | null>(null);

  /**
   * The pending flash timer. Held so a fast typist's second keypress clears the
   * first one's timer rather than letting it fire and blank the new flash.
   */
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A component unmounted mid-flash, for example because the call ended, would
  // otherwise leave a timer to fire into a torn-down component.
  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    },
    [],
  );

  const flash = (key: DtmfKey) => {
    if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    setPressedKey(key);
    flashTimerRef.current = setTimeout(() => {
      setPressedKey(null);
      flashTimerRef.current = null;
    }, PRESS_FLASH_MS);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;

    // Space and Enter are the browser's own way of pressing the focused button,
    // and intercepting them here would fire the handler twice.
    if (event.key === " " || event.key === "Enter") return;

    // A modifier means the user is driving the browser, not the keypad: Cmd-R
    // should reload rather than send a tone.
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const key = toDtmfKey(event.key);
    if (key === null) return;

    event.preventDefault();
    flash(key);
    onPress(key);
  };

  return (
    <div
      // `group` with a name, so a screen reader announces what these twelve
      // buttons collectively are before the user starts arrowing through them.
      role="group"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={cn(
        // Three equal columns, which is the layout on every telephone ever made.
        // Anything else forces the user to read the keypad instead of using muscle
        // memory. No wider than a form measure: a keypad stretched across a panel
        // is slower to use than a compact one.
        "grid grid-cols-3 gap-2 max-w-form",
        className,
      )}
    >
      {keypadLayout.map((entry) => (
        <button
          key={entry.key}
          type="button"
          disabled={disabled}
          // The spoken name, which is the digit or the word, never the letter
          // group. See the note on the letters span below.
          aria-label={entry.name}
          onClick={() => onPress(entry.key)}
          className={cn(KEY, pressedKey === entry.key && KEY_PRESSED)}
        >
          {/*
            Hidden from assistive technology because `aria-label` above is the
            accessible name, and without this a screen reader would read the digit
            and then the letters after it.

            Tabular figures because a keypad is a grid of numbers, and proportional
            digits make the rows visibly ragged.
          */}
          <span aria-hidden="true" className="text-lg font-medium leading-none tabular">
            {entry.key}
          </span>
          {entry.letters === "" ? null : (
            /*
              The letter group. Present because IVR prompts say "press the key for
              J", and absent from the accessible name because a screen reader
              reading "2 A B C" on every key makes the keypad slower, not clearer.
            */
            <span
              aria-hidden="true"
              className="mt-1 text-2xs leading-none tracking-wider text-subtle-foreground"
            >
              {entry.letters}
            </span>
          )}
        </button>
      ))}
      {/*
        Discoverable only by a screen reader, because a sighted user finds this out
        by typing, while a screen reader user has no way to guess that the keypad
        accepts typed digits at all.
      */}
      <VisuallyHidden as="div">Type a digit, star, or pound to send a tone.</VisuallyHidden>
    </div>
  );
}
