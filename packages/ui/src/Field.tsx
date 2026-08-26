"use client";

import { useId } from "react";
import * as stylex from "@stylexjs/stylex";
import { space } from "@voxai/tokens/space.stylex";
import { HelpText } from "./HelpText";
import { Label } from "./Label";
import type { PolymorphicProps } from "./style-props";

/**
 * Wires a label, a control, a hint, and an error message into one accessible
 * unit.
 *
 * This is the primitive that makes every form in the product accessible by
 * default. The ids that connect a label to its input and an error to the control
 * it describes are generated here and handed to the caller, so a feature file
 * cannot forget them, invent a colliding id, or wire `aria-describedby` to
 * something that is not rendered.
 *
 * The control is a render prop rather than plain children because the ids only
 * exist inside this component. Context would work too, but it would require
 * every control to opt in and read it, and a control that forgot would fail
 * silently. A function argument is impossible to ignore.
 */

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    // Tight: a label, its control, and its message are one thing, and a larger
    // gap makes them read as three.
    gap: space.xs,
    minWidth: 0,
  },
});

/**
 * The wiring a control needs to be described by its label, hint, and error.
 * Spread onto the control: `{(field) => <Input {...field} />}`.
 */
export type FieldControlProps = {
  /** Matches the label's `htmlFor`. */
  id: string;
  /**
   * Points at the hint, the error, or both, in reading order. `undefined` when
   * there is neither, since an empty `aria-describedby` makes some screen
   * readers announce a blank description.
   */
  "aria-describedby": string | undefined;
  /** True when `error` is set, so the control paints and announces its state. */
  "aria-invalid": true | undefined;
  /** True when the field is required, mirroring the label's marker. */
  required: boolean | undefined;
};

export type FieldProps = Omit<PolymorphicProps<"div">, "children"> & {
  /** The control's visible name. */
  label: React.ReactNode;
  /**
   * Guidance shown under the control. Stays visible when an error appears, since
   * the hint usually explains the format the user got wrong.
   */
  hint?: React.ReactNode;
  /**
   * The validation message. Presence is what marks the field invalid, so a
   * field can never be red with no explanation of why.
   */
  error?: React.ReactNode;
  /** Marks the control required, on both the label and the control itself. */
  required?: boolean;
  /** Renders the control, given the ids and ARIA it must carry. */
  children: (field: FieldControlProps) => React.ReactNode;
};

export function Field({
  label,
  hint,
  error,
  required = false,
  style,
  children,
  ...rest
}: FieldProps) {
  // `useId` rather than a counter: it produces the same value on the server and
  // the client, so hydration does not mismatch.
  const controlId = useId();
  const hintId = useId();
  const errorId = useId();

  const hasHint = hint !== undefined;
  const hasError = error !== undefined;

  // Error first: when a field is wrong, the reason it is wrong matters more than
  // the general guidance, and a screen reader reads these in order.
  const describedBy = [hasError ? errorId : null, hasHint ? hintId : null]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <div {...rest} {...stylex.props(styles.root, style)}>
      <Label htmlFor={controlId} required={required}>
        {label}
      </Label>

      {children({
        id: controlId,
        "aria-describedby": describedBy === "" ? undefined : describedBy,
        "aria-invalid": hasError ? true : undefined,
        required: required ? true : undefined,
      })}

      {hasHint ? <HelpText id={hintId}>{hint}</HelpText> : null}

      {hasError ? (
        // `role="alert"` so the message is announced the moment it appears,
        // which is the point at which the user needs it. The element is
        // conditionally rendered rather than always present and empty, because
        // an alert region that exists from the start is announced on mount in
        // some screen readers.
        <HelpText id={errorId} tone="error" role="alert">
          {error}
        </HelpText>
      ) : null}
    </div>
  );
}
