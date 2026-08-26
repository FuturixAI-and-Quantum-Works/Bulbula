/**
 * Public entry point for the design system.
 *
 * Every export here is a primitive in the sense AGENTS.md means: it knows
 * nothing about agents, calls, or any other product concept, and could be
 * dropped into an unrelated product unchanged.
 */

// Layout
export { Box, type BoxProps } from "./Box";
export { Stack, type StackProps, type StackGap, type StackAlign, type StackJustify } from "./Stack";
export { Row, type RowProps, type RowGap, type RowAlign, type RowJustify } from "./Row";
// The dashboard frame and the title block every page opens with. Both own
// geometry only: what goes in the sidebar, the header, and the actions is the
// app's business.
export { AppShell, type AppShellProps } from "./AppShell";
export { PageBody, type PageBodyProps } from "./PageBody";
export { PageHeader, type PageHeaderProps } from "./PageHeader";

// Surfaces
export { Card, type CardProps, type CardPadding, type CardElevation, type CardTone } from "./Card";
export { Divider, type DividerProps } from "./Divider";

// Display
//
// `Icon` is the only place an icon is rendered, and `IconSvgElement` is
// re-exported through it so a feature file can type an icon prop without
// importing from `@hugeicons/react`. Icon *data* still comes from
// `@hugeicons/core-free-icons` at the call site: re-exporting hundreds of glyphs
// through this barrel would defeat tree-shaking.
export { Icon, type IconProps, type IconSize, type IconSvgElement } from "./Icon";
export { Badge, type BadgeProps, type BadgeTone, type BadgeSize } from "./Badge";
export { Spinner, type SpinnerProps, type SpinnerSize, type SpinnerTone } from "./Spinner";
export { Skeleton, SkeletonText, type SkeletonProps, type SkeletonTextProps } from "./Skeleton";
export { EmptyState, type EmptyStateProps } from "./EmptyState";

// Overlays
export { Dialog, DialogClose, DialogTrigger, type DialogProps } from "./Dialog";
// An edge-anchored panel. Separate from `Dialog` because a drawer is pinned,
// full-height, and dismissed by leaving rather than by resolving.
export { Drawer, DrawerClose, type DrawerProps } from "./Drawer";
export {
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  type MenuProps,
  type MenuItemProps,
  type MenuLabelProps,
} from "./Menu";
export { Tooltip, TooltipProvider, type TooltipProps } from "./Tooltip";
export { Toaster, toast, type ToastOptions } from "./Toast";

// Navigation
export { NavItem, type NavItemProps } from "./NavItem";
export { Tabs, TabPanel, type TabsProps, type TabPanelProps, type TabDefinition } from "./Tabs";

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

// Actions
export { Button, type ButtonProps, type ButtonVariant, type ButtonSize } from "./Button";
// A link wearing `Button`'s appearance, for an action that navigates. Shares
// `Button`'s variant map rather than copying it, so the two cannot drift.
export { ButtonLink, type ButtonLinkProps } from "./ButtonLink";
export {
  IconButton,
  type IconButtonProps,
  type IconButtonVariant,
  type IconButtonSize,
} from "./IconButton";
// For a control that opens something and shows a composite of its current state,
// which is the one shape `Button` cannot express without being restyled.
export { TriggerButton, type TriggerButtonProps } from "./TriggerButton";

// Form controls
export { Input, type InputProps, type InputSize } from "./Input";
export { Textarea, type TextareaProps, type TextareaSize } from "./Textarea";
export { Select, type SelectProps, type SelectSize } from "./Select";
export { Checkbox, type CheckboxProps, type CheckboxSize } from "./Checkbox";
export { Switch, type SwitchProps, type SwitchSize } from "./Switch";
export { Slider, type SliderProps } from "./Slider";
export { RadioGroup, type RadioGroupProps, type RadioOption } from "./RadioGroup";

// Form structure
export { Form, type FormProps } from "./Form";
export { Field, type FieldProps, type FieldControlProps } from "./Field";
export { Fieldset, type FieldsetProps } from "./Fieldset";
export { Label, type LabelProps, type LabelSize } from "./Label";
export { HelpText, type HelpTextProps, type HelpTextTone } from "./HelpText";

// Accessibility
export { VisuallyHidden, type VisuallyHiddenProps } from "./VisuallyHidden";
export { SkipLink, type SkipLinkProps } from "./SkipLink";

// Voice
//
// `CallStatus` is re-exported as `CallStatusValue` because `@voxai/core` exports
// a `CallStatus` of its own, and a screen importing both would otherwise have to
// alias one at every call site. Core's is the domain enum and wins the name.
export {
  AgentStateIndicator,
  AudioLevelMeter,
  CallStatusDot,
  DtmfKeypad,
  LiveWaveform,
  TranscriptTurn,
  TranscriptView,
  VoiceOrb,
  WaveformScrubber,
  type AgentState,
  type AgentStateIndicatorProps,
  type AudioLevelMeterOrientation,
  type AudioLevelMeterProps,
  type CallStatus as CallStatusValue,
  type CallStatusDotProps,
  type DtmfKey,
  type DtmfKeypadProps,
  type LiveWaveformProps,
  type LiveWaveformTone,
  type TranscriptRole,
  type TranscriptTurnProps,
  type TranscriptViewProps,
  type VoiceOrbProps,
  type VoiceOrbSize,
  type WaveformScrubberProps,
} from "./voice";
