"use client";

import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { media } from "@voxai/tokens/media.stylex";
import { font, fontSize, fontWeight, letterSpacing, lineHeight } from "@voxai/tokens/type.stylex";
import { VisuallyHidden } from "../VisuallyHidden";
import type { BaseProps } from "../style-props";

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
 * typing does not queue up a backlog of flashes. Not a duration token because
 * this is a timer rather than a transition; the two are different things and the
 * motion scale is calibrated for the latter.
 */
const PRESS_FLASH_MS = 180;

const styles = stylex.create({
  grid: {
    display: "grid",
    // Three equal columns, which is the layout on every telephone ever made.
    // Anything else forces the user to read the keypad instead of using muscle
    // memory.
    gridTemplateColumns: "repeat(3, 1fr)",
    gap: space.sm,
    // Wide enough for three 44px targets plus gaps, and no wider: a keypad
    // stretched across a panel is slower to use than a compact one.
    maxWidth: size.measureForm,
  },

  key: {
    display: "inline-flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 0,

    // The full touch minimum on both axes, as a real box rather than an
    // extended hit area: a keypad is pressed repeatedly and in a hurry, so the
    // visible key should be the whole target.
    minWidth: size.touchTarget,
    minHeight: size.touchTarget,
    // Squarer than tall, so a column of four rows stays compact on a phone.
    aspectRatio: "1.2",
    padding: 0,

    borderRadius: radius.md,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: {
      default: color.border,
      ":hover:not(:disabled)": color.borderStrong,
      ":disabled": color.borderSubtle,
    },
    backgroundColor: {
      default: color.surface,
      ":hover:not(:disabled)": color.surfaceHover,
      ":active:not(:disabled)": color.surfaceActive,
      ":disabled": color.bgSunken,
    },
    color: {
      default: color.text,
      ":disabled": color.textDisabled,
    },

    cursor: { default: "pointer", ":disabled": "not-allowed" },
    userSelect: "none",
    WebkitTapHighlightColor: "transparent",

    transitionProperty: "background-color, border-color, transform",
    transitionDuration: { default: duration.instant, [media.reducedMotion]: "0s" },
    transitionTimingFunction: easing.out,

    outlineStyle: "none",
    ":focus-visible": {
      outlineStyle: "solid",
      outlineWidth: border.thick,
      outlineColor: color.focusRing,
      outlineOffset: border.thick,
    },
  },

  /**
   * The flash shown for a keyboard press, matching what `:active` does for a
   * pointer press. Reduced motion keeps the color change and drops the scale,
   * so the feedback survives without the movement.
   */
  pressed: {
    backgroundColor: color.accentSubtle,
    borderColor: color.accent,
    transform: { default: "scale(0.96)", [media.reducedMotion]: "none" },
  },

  digit: {
    fontFamily: font.sans,
    fontSize: fontSize.lg,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.none,
    // A keypad is a column of numbers, and proportional digits make the rows
    // visibly ragged.
    fontVariantNumeric: "tabular-nums",
  },

  /**
   * The letter group under a digit. Present because IVR prompts say "press the
   * key for J", and absent from the accessible name because a screen reader
   * reading "2 A B C" on every key makes the keypad slower, not clearer.
   */
  letters: {
    fontFamily: font.sans,
    fontSize: fontSize.xxs,
    letterSpacing: letterSpacing.wider,
    lineHeight: lineHeight.none,
    color: color.textSubtle,
    marginTop: space.xs,
  },
});

export type DtmfKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "*" | "#";

/**
 * The keys in layout order, each with its letter group and the name a screen
 * reader should announce. `*` and `#` need spelled-out names: a screen reader
 * reads the bare characters as "star" or "number sign" inconsistently, and the
 * user needs to know which key they are on.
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
 * Narrows a typed character to a key. Returns `null` for anything else, so a
 * stray letter or an arrow key falls through to the browser.
 */
function toDtmfKey(character: string): DtmfKey | null {
  if (!validKeys.has(character)) return null;
  // SAFETY: `validKeys` is built from `keypadLayout`, whose `key` field is
  // constrained to `DtmfKey` by the `satisfies` above, so membership in the set
  // is exactly membership in the union.
  return character as DtmfKey;
}

export type DtmfKeypadProps = Omit<BaseProps, "children"> & {
  /** Called with the key that was pressed, by pointer or by keyboard. */
  onPress: (key: DtmfKey) => void;
  /** Blocks every key, for a call that is not connected yet. */
  disabled?: boolean;
  /**
   * Accessible name for the group. Defaults to "Keypad". Name it per call if a
   * screen can show more than one.
   */
  label?: string;
};

export function DtmfKeypad({
  onPress,
  disabled = false,
  label = "Keypad",
  style,
  ...rest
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
      {...rest}
      // `group` with a name, so a screen reader announces what these twelve
      // buttons collectively are before the user starts arrowing through them.
      role="group"
      aria-label={label}
      onKeyDown={handleKeyDown}
      {...stylex.props(styles.grid, style)}
    >
      {keypadLayout.map((entry) => (
        <button
          key={entry.key}
          type="button"
          disabled={disabled}
          // The spoken name, which is the digit or the word, never the letter
          // group. See the note on `styles.letters`.
          aria-label={entry.name}
          onClick={() => onPress(entry.key)}
          {...stylex.props(styles.key, pressedKey === entry.key && styles.pressed)}
        >
          {/*
            Hidden from assistive technology because `aria-label` above is the
            accessible name, and without this a screen reader would read the
            digit and the letters after it.
          */}
          <span aria-hidden="true" {...stylex.props(styles.digit)}>
            {entry.key}
          </span>
          {entry.letters === "" ? null : (
            <span aria-hidden="true" {...stylex.props(styles.letters)}>
              {entry.letters}
            </span>
          )}
        </button>
      ))}
      {/*
        Discoverable only by a screen reader, because a sighted user finds this
        out by typing, while a screen reader user has no way to guess that the
        keypad accepts typed digits at all.
      */}
      <VisuallyHidden as="div">Type a digit, star, or pound to send a tone.</VisuallyHidden>
    </div>
  );
}
