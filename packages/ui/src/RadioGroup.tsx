"use client";

import { useId } from "react";
import * as stylex from "@stylexjs/stylex";
import { color } from "@voxai/tokens/color.stylex";
import { border, radius, size, space } from "@voxai/tokens/space.stylex";
import { duration, easing } from "@voxai/tokens/motion.stylex";
import { fontSize, fontWeight, lineHeight } from "@voxai/tokens/type.stylex";
import { HelpText } from "./HelpText";
import { VisuallyHidden } from "./VisuallyHidden";
import type { PolymorphicProps } from "./style-props";

/**
 * A set of mutually exclusive choices, built on real `<input type="radio">`
 * elements sharing a `name`.
 *
 * Native radios are what make arrow-key navigation work: the browser treats a
 * shared `name` as one roving-tabstop group, so Up/Down and Left/Right move
 * between options and Tab leaves the group entirely. Reimplementing that with
 * `div`s and key handlers is a lot of code that ends up worse.
 *
 * Options are a prop rather than children because the group owns the `name` that
 * binds them, and passing children would let a caller forget it and silently
 * produce a set of independent checkboxes-in-radio-clothing.
 */

const styles = stylex.create({
  fieldset: {
    // A fieldset carries a default border and padding in every browser, and it
    // is the group's legend that should communicate grouping here, not a box.
    borderStyle: "none",
    margin: 0,
    padding: 0,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },

  legend: {
    // A legend is not a flex item of its fieldset, so its spacing has to come
    // from its own margin rather than the fieldset's gap.
    padding: 0,
    marginBlockEnd: space.xs,
    color: color.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
  },

  options: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },

  optionsHorizontal: {
    flexDirection: "row",
    // Wraps rather than overflowing when the options do not fit the row.
    flexWrap: "wrap",
    columnGap: space.lg,
  },

  row: {
    display: "inline-flex",
    alignItems: "flex-start",
    gap: space.sm,
    minHeight: size.touchTarget,
    paddingBlock: space.sm,
    cursor: "pointer",
  },

  rowDisabled: {
    cursor: "not-allowed",
  },

  dot: {
    appearance: "none",
    margin: 0,
    marginBlockStart: space.xs,
    flexShrink: 0,
    aspectRatio: "1",
    width: size.iconMd,
    position: "relative",
    display: "inline-block",

    // Circular, which is the only reliable way a user tells a radio from a
    // checkbox before reading anything.
    borderRadius: radius.full,
    borderStyle: "solid",
    borderWidth: border.thin,
    borderColor: {
      default: color.borderStrong,
      ":checked": color.accent,
      ":hover:not(:disabled)": color.accentBorder,
      ":disabled": color.border,
    },
    backgroundColor: {
      default: color.surface,
      ":checked": color.accent,
      ":disabled": color.bgSunken,
    },

    cursor: "inherit",

    transitionProperty: "background-color, border-color",
    transitionDuration: duration.instant,
    transitionTimingFunction: easing.out,

    outlineStyle: {
      default: "none",
      ":focus-visible": "solid",
    },
    outlineWidth: border.thick,
    outlineColor: color.focusRing,
    outlineOffset: border.thick,

    /**
     * The inner dot. A scaled pseudo-element rather than a border trick, so it
     * can animate from nothing to full size on selection.
     */
    "::after": {
      content: "",
      position: "absolute",
      top: "50%",
      left: "50%",
      backgroundColor: {
        default: color.textOnSolid,
        ":disabled": color.textDisabled,
      },
      borderRadius: radius.full,
      width: space.xs,
      height: space.xs,
      scale: {
        default: "0",
        ":checked": "1",
      },
      translate: "-50% -50%",
      transitionProperty: "scale",
      transitionDuration: duration.fast,
      transitionTimingFunction: easing.out,
    },
  },

  label: {
    color: color.text,
    fontSize: fontSize.md,
    lineHeight: lineHeight.normal,
    userSelect: "none",
  },

  labelDisabled: {
    color: color.textDisabled,
  },

  optionText: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
    minWidth: 0,
  },
});

/**
 * One choice in the group. `value` is what the form submits; `label` is what the
 * user reads.
 */
export type RadioOption = {
  value: string;
  label: React.ReactNode;
  /** Extra detail under the label, for a choice whose consequence is not obvious. */
  hint?: React.ReactNode;
  /** Unavailable, but still announced and still readable. */
  disabled?: boolean;
};

export type RadioGroupProps = Omit<
  PolymorphicProps<"fieldset">,
  "children" | "onChange" | "form"
> & {
  /** The group's accessible name, rendered as the legend. */
  label: React.ReactNode;
  /**
   * Hides the legend visually while keeping it as the group's name, for a group
   * whose purpose is already stated by a surrounding heading.
   */
  labelHidden?: boolean;
  /**
   * Shared `name` for the radios. Generated when omitted, which is correct for a
   * client-only group; supply it when the form is posted to a server that expects
   * a specific field name.
   */
  name?: string;
  /** The available choices. */
  options: readonly RadioOption[];
  /** The selected `value`, for a controlled group. */
  value?: string;
  /** The initially selected `value`, for an uncontrolled group. */
  defaultValue?: string;
  /** Called with the newly selected `value`. */
  onChange?: (value: string) => void;
  /** Guidance for the group as a whole, rendered under the legend. */
  hint?: React.ReactNode;
  /** Lays the options out in a row, for two or three short choices. */
  horizontal?: boolean;
  /** Disables every option in the group. */
  disabled?: boolean;
};

export function RadioGroup({
  label,
  labelHidden = false,
  name,
  options,
  value,
  defaultValue,
  onChange,
  hint,
  horizontal = false,
  disabled = false,
  style,
  ...rest
}: RadioGroupProps) {
  const generatedName = useId();
  const groupName = name ?? generatedName;
  const hintId = useId();

  return (
    <fieldset
      {...rest}
      // A `<fieldset>` with a `<legend>` is already a labelled group, but the
      // explicit role is what makes assistive technology announce "radio group,
      // 1 of 3" rather than reading it as a generic grouping.
      role="radiogroup"
      aria-describedby={hint === undefined ? undefined : hintId}
      {...stylex.props(styles.fieldset, style)}
    >
      {labelHidden ? (
        <VisuallyHidden as="legend">{label}</VisuallyHidden>
      ) : (
        <legend {...stylex.props(styles.legend)}>{label}</legend>
      )}

      {hint === undefined ? null : <HelpText id={hintId}>{hint}</HelpText>}

      <div {...stylex.props(styles.options, horizontal && styles.optionsHorizontal)}>
        {options.map((option) => {
          const isDisabled = disabled || option.disabled === true;
          return (
            <label
              key={option.value}
              {...stylex.props(styles.row, isDisabled && styles.rowDisabled)}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                // A radio group is controlled only when `value` is supplied;
                // otherwise `defaultChecked` seeds it and the DOM owns the
                // selection.
                checked={value === undefined ? undefined : value === option.value}
                defaultChecked={
                  value === undefined && defaultValue !== undefined
                    ? defaultValue === option.value
                    : undefined
                }
                disabled={isDisabled}
                onChange={(event) => {
                  if (event.target.checked) {
                    onChange?.(option.value);
                  }
                }}
                {...stylex.props(styles.dot)}
              />
              <span {...stylex.props(styles.optionText)}>
                <span
                  {...stylex.props(styles.label, isDisabled && styles.labelDisabled)}
                >
                  {option.label}
                </span>
                {option.hint === undefined ? null : <HelpText>{option.hint}</HelpText>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
