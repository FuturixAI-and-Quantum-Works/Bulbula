import type { EditorCardId } from "./editor-places";

/**
 * Brings a card into view and puts the cursor on the first field in it that is marked
 * invalid, or on nothing when none is, so a "fix" link lands on the thing to fix.
 *
 * Done on the DOM because the fields are owned by deeply nested primitives, and threading
 * a ref to each of them through the cards for the sake of one scroll would be a lot of
 * plumbing for something the platform already does with a selector.
 */
export function revealCard(card: EditorCardId): void {
  const element = document.getElementById(card);
  if (element === null) return;
  element.scrollIntoView({ behavior: "smooth", block: "start" });
  const invalid = element.querySelector<HTMLElement>('[aria-invalid="true"]');
  invalid?.focus({ preventScroll: true });
}
