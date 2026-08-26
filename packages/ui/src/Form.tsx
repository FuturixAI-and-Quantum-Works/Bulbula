"use client";

import * as stylex from "@stylexjs/stylex";
import { space } from "@voxai/tokens/space.stylex";
import type { PolymorphicProps } from "./style-props";

/**
 * The only primitive that renders a `<form>`.
 *
 * A real form element rather than a div with a submit button, because it is what
 * gives Enter-to-submit, native required-field validation, and password-manager
 * recognition of the fields inside it.
 *
 * `onSubmit` calls `preventDefault` before the handler runs. Every form in this
 * app submits over fetch, so a full page navigation is always a bug, and making
 * each caller remember the same first line is a bug waiting to happen.
 *
 * This is a client component because it always attaches a submit handler, and a
 * server component cannot attach an event handler to a DOM element at all. A
 * form that submits without JavaScript would be a server action instead, which
 * is a different primitive.
 */

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    // The gap between distinct groups in a form. Individual fields inside a
    // `Fieldset` sit closer together, so the two levels read as a hierarchy.
    gap: space.xl,
    minWidth: 0,
  },
});

export type FormProps = Omit<PolymorphicProps<"form">, "onSubmit"> & {
  /**
   * Called on submit, after the default navigation is already prevented. Return
   * a promise and await it in the caller if the submission is async; this
   * primitive does not manage pending state, which belongs to the feature that
   * knows what is being submitted.
   */
  onSubmit?: (event: React.FormEvent<HTMLFormElement>) => void;
};

export function Form({ onSubmit, style, children, ...rest }: FormProps) {
  return (
    <form
      {...rest}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.(event);
      }}
      {...stylex.props(styles.root, style)}
    >
      {children}
    </form>
  );
}
