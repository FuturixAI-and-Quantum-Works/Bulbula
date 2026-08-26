/**
 * Public entry point for the design system.
 *
 * Unlike `@voxai/tokens`, this package can have a barrel: components are
 * ordinary modules, and only StyleX variable definitions have the constraint
 * that they must be imported from their defining file.
 *
 * Every export here is a primitive in the sense AGENTS.md means: it knows
 * nothing about agents, calls, or any other product concept, and could be
 * dropped into an unrelated product unchanged.
 */

// Layout
export { Box, type BoxProps } from "./Box";
export {
  Stack,
  type StackProps,
  type StackGap,
  type StackAlign,
  type StackJustify,
} from "./Stack";
export { Row, type RowProps, type RowGap, type RowAlign, type RowJustify } from "./Row";

// Surfaces
export {
  Card,
  type CardProps,
  type CardPadding,
  type CardElevation,
  type CardTone,
} from "./Card";

export { Divider, type DividerProps } from "./Divider";

// Display
export { Badge, type BadgeProps, type BadgeTone, type BadgeSize } from "./Badge";
export { Spinner, type SpinnerProps, type SpinnerSize, type SpinnerTone } from "./Spinner";

// Typography
export { Text, type TextProps, type TextSize, type TextWeight, type TextTone } from "./Text";
export {
  Heading,
  type HeadingProps,
  type HeadingLevel,
  type HeadingSize,
  type HeadingWeight,
  type HeadingTone,
} from "./Heading";

// Shared contracts
export type { BaseProps, ContainerProps, PolymorphicProps, StyleProp } from "./style-props";
