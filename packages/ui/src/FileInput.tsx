"use client";

import { useRef, useState } from "react";
import { cn } from "./cn";
import { Button } from "./Button";
import { Stack } from "./Stack";
import { Text } from "./Text";

/**
 * The only primitive that renders `<input type="file">`.
 *
 * ## Why the native input is hidden rather than styled
 *
 * A file input is the one control that genuinely cannot be restyled: its button is a
 * shadow-DOM part with no cross-browser hook, and `::file-selector-button` cannot be
 * made to match `Button`'s height, radius, and focus ring in every engine. So the
 * real input stays in the DOM, because the form has no file without it, and is visually
 * hidden while a `Button` triggers it.
 *
 * That hiding is done with the `VisuallyHidden` treatment rather than
 * `display: none`, and the distinction is load-bearing: a `display: none` input is
 * not focusable, so a keyboard user could never reach it and the label association
 * would announce nothing.
 *
 * ## Why it also accepts a drop
 *
 * Dropping a file on a target is the gesture people reach for first, and it costs one
 * handler. It is strictly an addition: the button is the accessible path and the drop
 * zone is unreachable by keyboard by nature, so nothing depends on it.
 *
 * ## What this component does not do
 *
 * It does not validate. A caller knows what its ingester accepts, and in this
 * product the honest answer is narrower than a MIME type suggests, since the worker
 * refuses PDF and Office documents outright rather than mangling them. So `accept` is
 * a hint to the file picker and `hint` is where the caller states the real rule, in
 * words, next to the control.
 */

export type FileInputProps = {
  /**
   * The control's accessible name, for example "Contact list". Required: a file input
   * announced as "browse" tells a screen reader user nothing about what to pick.
   */
  label: string;
  /**
   * Called with the chosen file, or with `null` when the selection is cleared.
   *
   * One file rather than a list. Every use in this product takes exactly one (a
   * contact CSV, a knowledge source), and a caller that accepts one file but receives
   * a `FileList` has to decide what to do with the second, which is a decision nobody
   * makes deliberately.
   */
  onFileChange: (file: File | null) => void;
  /**
   * The picker's filter, for example `.csv,text/csv`. A hint only: a user can always
   * override it in the dialog, and some systems ignore it, so the caller still has to
   * validate what arrives.
   */
  accept?: string;
  /**
   * What the caller actually accepts, in words. Worth filling in wherever the real
   * rule is narrower than `accept` implies, which is most of the time.
   */
  hint?: string;
  /**
   * The current file's name, when the caller is holding the selection.
   *
   * Explicitly `| undefined` rather than only optional. A caller tracking "no file
   * chosen yet" holds `undefined` in state and passes it straight through, and under
   * `exactOptionalPropertyTypes` a bare `fileName?: string` rejects that, which would
   * push a `{...(name === undefined ? {} : { fileName: name })}` spread into every
   * call site to work around a prop that should simply accept the absence.
   */
  fileName?: string | undefined;
  disabled?: boolean;
  /** Failed validation. Thickens the border as well as reddening it. */
  invalid?: boolean;
  /** Wired by `Field`, so the label and any error reach this control. */
  id?: string;
  "aria-describedby"?: string | undefined;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function FileInput({
  label,
  onFileChange,
  accept,
  hint,
  fileName,
  disabled = false,
  invalid = false,
  id,
  "aria-describedby": describedBy,
  className,
}: FileInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  /** Takes the first file of a selection or a drop, or reports the clear. */
  function handleFiles(files: FileList | null): void {
    const file = files?.item(0) ?? null;
    onFileChange(file);
  }

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 w-full min-w-0",
        "rounded-lg border border-dashed p-6 text-center",
        "transition-[border-color,background-color] duration-instant ease-out",
        isDragging ? "border-accent bg-accent-subtle" : "border-border-strong bg-surface",
        // Thicker as well as red, so the state survives greyscale.
        invalid && "border-2 border-danger",
        disabled && "bg-background-sunken border-border-default",
        className,
      )}
      onDragOver={(event) => {
        // Without `preventDefault` the browser navigates to the dropped file, which
        // loses whatever the user had typed into the rest of the form.
        event.preventDefault();
        if (!disabled) setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setIsDragging(false);
        if (disabled) return;
        handleFiles(event.dataTransfer.files);
      }}
    >
      {/*
        The real input. Visually hidden but focusable and labelled, so it is the
        control a screen reader and the `Field`'s label both address. `sr-only` is
        Tailwind's built-in version of the `VisuallyHidden` treatment; the component
        is not composed here because it would wrap the input in an extra element and
        `Button`'s click needs to reach this ref directly.
      */}
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label={label}
        className="sr-only"
        onChange={(event) => handleFiles(event.target.files)}
      />

      <Stack gap="xs" align="center">
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          // Opens the native picker. The input is the control; this is its trigger.
          onClick={() => inputRef.current?.click()}
        >
          Choose a file
        </Button>
        <Text size="xs" tone="subtle">
          or drop it here
        </Text>
      </Stack>

      {fileName === undefined ? null : (
        // `aria-live` so replacing the file is announced. Without it a keyboard user
        // who picks a second file gets no confirmation that anything changed.
        <Text size="sm" weight="medium" aria-live="polite" className="wrap-anywhere">
          {fileName}
        </Text>
      )}

      {hint === undefined ? null : (
        <Text size="xs" tone="muted">
          {hint}
        </Text>
      )}
    </div>
  );
}
