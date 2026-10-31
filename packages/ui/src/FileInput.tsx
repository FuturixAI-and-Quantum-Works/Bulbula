"use client";

import { useRef, useState } from "react";
import { Cancel01Icon, File01Icon, Upload04Icon } from "@hugeicons/core-free-icons";
import { cn } from "./cn";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { Row } from "./Row";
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
  /**
   * `stacked` is the centred box with the button under the hint. `row` is a single line
   * for a file the caller is holding: an icon tile, the file's name and what was read
   * from it, then a button to pick another and one to remove it. Use `row` where the
   * file is the thing being checked, so the result of reading it can sit right below.
   */
  layout?: "stacked" | "row";
  /**
   * What the caller read from the current file, for `row`: "1,284 rows read, 212 KB".
   * Shown under the name, so the user sees the file was understood.
   */
  detail?: string | undefined;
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
  layout = "stacked",
  detail,
  disabled = false,
  invalid = false,
  id,
  "aria-describedby": describedBy,
  className,
}: FileInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const isRow = layout === "row";

  /** Takes the first file of a selection or a drop, or reports the clear. */
  function handleFiles(files: FileList | null): void {
    const file = files?.item(0) ?? null;
    onFileChange(file);
  }

  /**
   * Removes the file, and empties the native input too. Left holding its value, the
   * input would not fire `change` when the same file is chosen again, so removing a
   * file and re-adding it after fixing it in a spreadsheet would do nothing.
   */
  function clear(): void {
    if (inputRef.current !== null) inputRef.current.value = "";
    onFileChange(null);
  }

  return (
    <div
      className={cn(
        isRow
          ? "flex flex-wrap items-center gap-4 w-full min-w-0 rounded-lg border border-dashed px-5 py-4"
          : "flex flex-col items-center justify-center gap-2 w-full min-w-0 rounded-lg border border-dashed p-6 text-center",
        "transition-[border-color,background-color] duration-instant ease-out",
        isDragging
          ? "border-accent bg-accent-subtle"
          : isRow
            ? "border-border-strong bg-background-sunken"
            : "border-border-strong bg-surface",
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

      {isRow ? (
        <>
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center justify-center size-11 rounded-md border border-border-default bg-surface text-foreground"
          >
            <Icon icon={File01Icon} size="lg" />
          </span>

          <Stack gap="none" className="grow basis-48">
            {fileName === undefined ? (
              <Text size="sm" weight="medium">
                Drop a file here, or choose one
              </Text>
            ) : (
              // `aria-live` so replacing the file is announced. Without it a keyboard
              // user who picks a second file gets no confirmation that anything changed.
              <Text size="sm" weight="medium" mono aria-live="polite">
                {fileName}
              </Text>
            )}
            {detail === undefined && hint === undefined ? null : (
              <Text size="sm" tone="muted">
                {detail ?? hint}
              </Text>
            )}
          </Stack>

          <Row gap="sm" align="center">
            <Button
              variant="secondary"
              size="sm"
              disabled={disabled}
              startIcon={<Icon icon={Upload04Icon} />}
              // Opens the native picker. The input is the control; this is its trigger.
              onClick={() => inputRef.current?.click()}
            >
              {fileName === undefined ? "Choose a file" : "Choose another file"}
            </Button>
            {fileName === undefined ? null : (
              <IconButton
                label={`Remove ${fileName}`}
                variant="ghost"
                size="sm"
                icon={<Icon icon={Cancel01Icon} size="sm" />}
                disabled={disabled}
                onClick={clear}
              />
            )}
          </Row>
        </>
      ) : (
        <>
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
        </>
      )}
    </div>
  );
}
