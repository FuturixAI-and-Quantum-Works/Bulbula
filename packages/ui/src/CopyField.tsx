"use client";

import { useEffect, useRef, useState } from "react";
import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Row } from "./Row";
import { Stack } from "./Stack";
import { Text } from "./Text";
import { VisuallyHidden } from "./VisuallyHidden";

/**
 * A value the user is meant to copy somewhere else, in mono type, with a copy button.
 *
 * The value is plain selectable text rather than an `<input readonly>`: a URL that
 * is longer than the box wraps and stays fully visible, which a clipped input does
 * not. Interaction pattern after the copy buttons in the ElevenLabs UI registry.
 */

/** How long "Copied" shows before the button goes back to "Copy". */
const COPIED_MS = 1800;

export type CopyFieldProps = {
  /** What the value is, as a visible label. */
  label: string;
  value: string;
  /** Layout adjustments from the caller. Never a design value; lint enforces it. */
  className?: string;
};

export function CopyField({ label, value, className }: CopyFieldProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      // Clipboard access is refused outside a secure context. The text stays
      // selectable, so the user can still take it by hand.
      setState("failed");
    }
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), COPIED_MS);
  }

  return (
    <Stack gap="xs" {...(className === undefined ? {} : { className })}>
      <Text size="sm" weight="medium">
        {label}
      </Text>
      <Row
        gap="sm"
        align="center"
        wrap={false}
        className="rounded-md border border-border-default bg-background-sunken py-2 ps-3 pe-2"
      >
        <Text size="sm" mono className="min-w-0 grow select-all">
          {value}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void copy()}
          startIcon={<Icon icon={state === "copied" ? Tick02Icon : Copy01Icon} />}
        >
          {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy"}
        </Button>
      </Row>
      <VisuallyHidden role="status">{state === "copied" ? `${label} copied` : ""}</VisuallyHidden>
    </Stack>
  );
}
