import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Icon, TableCell, Text } from "@voxai/ui";

/** The last cell of a row that leads somewhere: a quiet chevron at the trailing edge. */
export function ChevronCell() {
  return (
    <TableCell align="end">
      <Text as="span" tone="subtle">
        <Icon icon={ArrowRight01Icon} size="sm" />
      </Text>
    </TableCell>
  );
}
