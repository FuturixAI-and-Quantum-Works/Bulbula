import Link from "next/link";
import { AudioWave01Icon } from "@hugeicons/core-free-icons";
import { Icon, Row, Text, TextLink } from "@voxai/ui";

/**
 * The product's name at the top of the sidebar, linking home.
 *
 * Where the ElevenLabs app puts its wordmark: the first thing in the column, so the
 * sidebar reads as the product's own and the workspace below it as one of its
 * accounts. The glyph alone stands in on the collapsed rail.
 */

export type ProductMarkProps = {
  /** The name beside the glyph. Off on the collapsed rail, where there is no room. */
  showName: boolean;
};

export function ProductMark({ showName }: ProductMarkProps) {
  return (
    <TextLink as={Link} href="/overview" aria-label="Bulbula home">
      <Row as="span" gap="sm" align="center" wrap={false} className="min-w-0">
        <ProductGlyph />
        {showName ? (
          <Text as="span" size="lg" weight="semibold">
            Bulbula
          </Text>
        ) : null}
      </Row>
    </TextLink>
  );
}

function ProductGlyph() {
  return (
    <Row
      as="span"
      gap="none"
      align="center"
      justify="center"
      wrap={false}
      className="shrink-0 size-6 rounded-sm bg-accent-solid text-on-accent"
    >
      <Icon icon={AudioWave01Icon} size="sm" />
    </Row>
  );
}
