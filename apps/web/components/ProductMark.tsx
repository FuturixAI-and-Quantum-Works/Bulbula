import Link from "next/link";
import { Logo, TextLink } from "@voxai/ui";

/**
 * The product's logo at the top of the sidebar, linking home.
 *
 * The first thing in the column, so the sidebar reads as the product's own and the
 * workspace below it as one of its accounts. The b monogram alone stands in on the
 * collapsed rail, where the lockup would not fit.
 */

export type ProductMarkProps = {
  /** The full lockup. Off on the collapsed rail, where there is no room. */
  showName: boolean;
  /** Called when the link is followed, so the mobile drawer can close even on Home itself. */
  onNavigate?: () => void;
};

export function ProductMark({ showName, onNavigate }: ProductMarkProps) {
  return (
    <TextLink
      as={Link}
      href="/overview"
      aria-label="Bulbula home"
      onClick={onNavigate}
      className="inline-flex items-center"
    >
      <Logo variant={showName ? "lockup" : "mark"} size="md" decorative />
    </TextLink>
  );
}
