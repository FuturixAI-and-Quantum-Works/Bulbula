"use client";

import { useRef, useState } from "react";
import { Button, Row, SheetFooter, Text } from "@voxai/ui";

/**
 * The sheet's pinned actions: "Reset all to defaults" and "Done".
 *
 * Resetting every setting is the one action here that cannot be undone from the sheet, so
 * it asks first, in place: the question appears above the buttons rather than in a second
 * dialog stacked on a dialog. Focus lands on Cancel when the question opens, since that is
 * the safe answer, and goes back to where it was when the question closes.
 */

export type AdvancedSettingsFooterProps = {
  /** How many settings differ from the defaults, across every section. */
  changedTotal: number;
  onResetAll: () => void;
  onDone: () => void;
};

export function AdvancedSettingsFooter({
  changedTotal,
  onResetAll,
  onDone,
}: AdvancedSettingsFooterProps) {
  const [confirming, setConfirming] = useState(false);
  const resetRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  return (
    <SheetFooter className="justify-between">
      {confirming ? (
        <Row
          gap="sm"
          align="center"
          wrap
          className="basis-full"
          role="group"
          aria-label="Confirm reset"
        >
          <Text as="span" size="sm" className="min-w-0 grow basis-48">
            Put {changedTotal} changed {changedTotal === 1 ? "setting" : "settings"} back to their
            defaults? The provider, model and voice stay as they are.
          </Text>
          <Button
            variant="secondary"
            size="sm"
            // The safe answer gets focus, so Enter right after opening cannot reset by habit.
            autoFocus
            onClick={() => {
              setConfirming(false);
              resetRef.current?.focus();
            }}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setConfirming(false);
              onResetAll();
              // Nothing is left to reset, so the reset button is about to be disabled.
              doneRef.current?.focus();
            }}
          >
            Reset {changedTotal === 1 ? "it" : "all"}
          </Button>
        </Row>
      ) : null}
      <Button
        ref={resetRef}
        variant="ghost"
        size="sm"
        disabled={changedTotal === 0}
        aria-expanded={confirming}
        onClick={() => setConfirming(true)}
      >
        Reset all to defaults
      </Button>
      <Button ref={doneRef} variant="primary" size="sm" onClick={onDone}>
        Done
      </Button>
    </SheetFooter>
  );
}
