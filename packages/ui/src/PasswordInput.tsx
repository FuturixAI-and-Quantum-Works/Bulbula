"use client";

import { useState } from "react";
import { ViewIcon, ViewOffIcon } from "@hugeicons/core-free-icons";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { Input, type InputProps } from "./Input";

/**
 * A password field with a show/hide toggle.
 *
 * A primitive of its own rather than a flag on `Input`, because the visibility
 * state and the toggle's accessible name only exist for this one field type.
 * Everything else about the field is `Input`, so it spreads the same
 * `Field` wiring.
 *
 * The toggle is `aria-pressed` and keeps one stable name, "Show password", so a
 * screen reader hears a state change rather than a control that renames itself.
 * It is skipped by neither the tab order nor the form: it is a `button` with
 * `type="button"`, so Enter in the field still submits.
 */

export type PasswordInputProps = Omit<
  InputProps,
  "type" | "endAdornment" | "endAction" | "startAdornment"
>;

export function PasswordInput(props: PasswordInputProps) {
  const [isVisible, setIsVisible] = useState(false);

  return (
    <Input
      {...props}
      type={isVisible ? "text" : "password"}
      endAction={
        <IconButton
          size="sm"
          label="Show password"
          aria-pressed={isVisible}
          icon={<Icon icon={isVisible ? ViewOffIcon : ViewIcon} size="md" />}
          onClick={() => setIsVisible((current) => !current)}
        />
      }
    />
  );
}
