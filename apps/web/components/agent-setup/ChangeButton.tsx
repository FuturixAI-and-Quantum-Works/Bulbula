import { Button } from "@voxai/ui";

/**
 * The "Change" on a review row. Every row says the same word, so each is named for the
 * answer it goes back to, such as "Change the voice", or a screen reader hears five
 * identical buttons.
 */

export type ChangeButtonProps = {
  /** What the button is for, such as "Change the voice". */
  label: string;
  onClick: () => void;
};

export function ChangeButton({ label, onClick }: ChangeButtonProps) {
  return (
    <Button variant="ghost" size="sm" aria-label={label} onClick={onClick}>
      Change
    </Button>
  );
}
