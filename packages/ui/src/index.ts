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
// A responsive grid of equal cells that drops a column as the space narrows.
export { Grid, type GridProps, type GridColumns, type GridGap } from "./Grid";
// The dashboard frame and the title block every page opens with. Both own
// geometry only: what goes in the sidebar, the header, and the actions is the
// app's business.
export { AppShell, type AppShellProps } from "./AppShell";
export { PageBody, type PageBodyProps } from "./PageBody";
export { PageHeader, type PageHeaderProps } from "./PageHeader";
// One calm column, centred in the space it is given, for a step in a short wizard.
export { CenteredColumn, type CenteredColumnProps } from "./CenteredColumn";

// Brand
//
// The logo follows the theme through `logo-ink` and `logo-bubble`. The aura is the
// decorative glow for a voice moment, clipped to its own box.
export { Logo, type LogoProps, type LogoSize } from "./Logo";
export { Aura, type AuraProps } from "./Aura";
export { Ornament, type OrnamentProps } from "./Ornament";
// A glyph in a round tinted disc, at the head of a message about something that went wrong.
export { IconDisc, type IconDiscProps } from "./IconDisc";
export { Avatar, type AvatarProps } from "./Avatar";
// A glyph in a small round disc, at the head of a row or a card.
export { IconCircle, type IconCircleProps, type IconCircleTone } from "./IconCircle";

// Surfaces
export { Card, type CardProps, type CardPadding, type CardVariant, type CardTone } from "./Card";
export { Divider, type DividerProps } from "./Divider";

// Data display
//
// The table family ships from one file because none of its parts is
// independently nameable: a `TableCell` outside a `TableRow` is invalid HTML, so
// these are one compound component rather than several related primitives. Same
// shape as `Menu` and its items.
export {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  type TableBodyProps,
  type TableCellProps,
  type TableHeadProps,
  type TableHeaderCellProps,
  type TableProps,
  type TableRowProps,
} from "./Table";
// A row spanning the whole table that names a group of rows ("History", "Apps · 3") or
// stands in for an empty one.
export { TableSectionRow, type TableSectionRowProps } from "./TableSectionRow";
export {
  DescriptionList,
  type DescriptionItem,
  type DescriptionListProps,
} from "./DescriptionList";
export { StatTile, type StatTileProps } from "./StatTile";
// Several `StatTile`s in one card, split by hairlines.
export { StatStrip, type StatStripProps } from "./StatStrip";
// The pieces a `StatTile` is built from, exported because a figure sometimes
// needs a change chip or a trend line outside a tile.
export {
  DeltaChip,
  type DeltaChipProps,
  type DeltaDirection,
  type DeltaSentiment,
} from "./DeltaChip";
export { Sparkline, type SparklineProps } from "./Sparkline";
// Charts, built from divs and theme tokens rather than a charting library: every
// library ships its own colors and pixel dimensions, which is the token bypass
// AGENTS.md §3 forbids. It renders an accessible table of the same figures
// alongside the picture, because a picture of thirty numbers is nothing to a
// screen reader.
export { BarChart, type BarChartDatum, type BarChartProps } from "./BarChart";
// Time-series charts on one shared geometry (same y gutter, one equal column per
// day), so charts stacked on a page line up day for day. Bars and breakdown rows can
// be links, through the caller's router link component.
export {
  StackedBarChart,
  type StackedBarChartProps,
  type StackedBarDatum,
  type StackedBarSeries,
} from "./StackedBarChart";
export { LineChart, type LineChartProps, type LineDatum, type LineSeries } from "./LineChart";
export { BreakdownList, type BreakdownListProps, type BreakdownRow } from "./BreakdownList";
export type { ChartTone } from "./chart-support";
// A track split into several states of one whole: a campaign's contacts are
// done, dialling, failed, or waiting, and four separate bars make that harder to
// read than one divided track.
export {
  ProgressBar,
  type ProgressBarProps,
  type ProgressSegment,
  type ProgressTone,
} from "./ProgressBar";

// Display
//
// `Icon` is the only place an icon is rendered, and `IconSvgElement` is
// re-exported through it so a feature file can type an icon prop without
// importing from `@hugeicons/react`. Icon *data* still comes from
// `@hugeicons/core-free-icons` at the call site: re-exporting hundreds of glyphs
// through this barrel would defeat tree-shaking.
export { Icon, type IconProps, type IconSize, type IconSvgElement } from "./Icon";
export { Badge, type BadgeProps, type BadgeTone, type BadgeSize } from "./Badge";
// A colored dot and its word: one entry of a legend.
export { SeriesKey, type SeriesKeyProps, type SeriesTone } from "./SeriesKey";
// One whole split into labelled parts, as a legend and a thin bar.
export { PartsBar, type PartsBarPart, type PartsBarProps } from "./PartsBar";
// The one status mark: a dot and a word. `Badge` is for counts and tags.
export { Status, type StatusProps, type StatusTone, type StatusSize } from "./Status";
// A relative time with its exact moment kept alongside, in the title and for
// screen readers.
export { Timestamp, type TimestampProps } from "./Timestamp";
// A short row of mutually exclusive choices, all visible: a date preset.
export {
  SegmentedControl,
  type SegmentedControlProps,
  type SegmentedOption,
} from "./SegmentedControl";
export { Spinner, type SpinnerProps, type SpinnerSize, type SpinnerTone } from "./Spinner";
export { Skeleton, SkeletonText, type SkeletonProps, type SkeletonTextProps } from "./Skeleton";
export { EmptyState, type EmptyStateProps } from "./EmptyState";
// A persistent explanation attached to the content it concerns. Distinct from
// `Toast`, which disappears on a timer: a legal constraint on calling hours or a
// file type the ingester refuses has to stay on screen while the user acts on it.
export { Callout, type CalloutProps, type CalloutTone } from "./Callout";

// A heading that shows or hides what is under it, for content that is real but rarely
// wanted. Not a place for anything the user has to act on.
export { Disclosure, type DisclosureProps } from "./Disclosure";
// One choice from two or three options as large side-by-side cards: when a call happens.
export { ChoiceCards, type ChoiceCardOption, type ChoiceCardsProps } from "./ChoiceCards";
// One choice from a short list as rows in a single card: a template, a voice, a number.
export { ChoiceList, type ChoiceListOption, type ChoiceListProps } from "./ChoiceList";
// The rows of a settings or review list: a hairline card, and the two kinds of row that
// go in it.
export { RowList, type RowListProps } from "./RowList";
export { SettingRow, type SettingRowProps } from "./SettingRow";
export { ReviewRow, type ReviewRowProps } from "./ReviewRow";
// A row you open rather than toggle: a provider, a step. It never grows in place.
export { ItemRow, type ItemRowProps } from "./ItemRow";
export { LinkRow, type LinkRowProps } from "./LinkRow";
export { StepIndicator, type StepIndicatorProps } from "./StepIndicator";
// The enclosed, vertical form of `NumberedSteps`, for a narrow panel beside a form,
// with the reader's current step marked.
export { StepList, type StepListItem, type StepListProps } from "./StepList";
// Icon tile, name and one line of detail, repeated: what a thing holds or includes.
export { FeatureList, type FeatureListItem, type FeatureListProps } from "./FeatureList";
// Plain lines with an in-or-out icon: what a new workspace starts with.
export { SummaryList, type SummaryListItem, type SummaryListProps } from "./SummaryList";
export { NumberedSteps, type NumberedStep, type NumberedStepsProps } from "./NumberedSteps";
export { ShimmeringText, type ShimmeringTextProps } from "./ShimmeringText";
export { MessageBubble, type MessageBubbleProps, type MessageRole } from "./MessageBubble";
export { VoiceBar, type VoiceBarPhase, type VoiceBarProps } from "./VoiceBar";

// Overlays
export { Dialog, DialogClose, DialogTrigger, type DialogProps } from "./Dialog";
// An edge-anchored panel. Separate from `Dialog` because a drawer is pinned,
// full-height, and dismissed by leaving rather than by resolving.
export { Drawer, DrawerClose, type DrawerProps } from "./Drawer";
export {
  Menu,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  type MenuProps,
  type MenuItemProps,
  type MenuLabelProps,
  type MenuRadioGroupProps,
  type MenuRadioItemProps,
} from "./Menu";
// A keyboard-first launcher over grouped results. Separate from `Dialog`, which
// carries a title bar and a footer a launcher has no use for.
export {
  CommandPalette,
  type CommandGroup,
  type CommandItem,
  type CommandPaletteProps,
} from "./CommandPalette";
export { Tooltip, TooltipProvider, type TooltipProps } from "./Tooltip";
// A floating panel that can hold explanation or a field, where `Tooltip` is hover-only
// and `Menu` is a list of actions.
export { Popover, type PopoverProps } from "./Popover";
// Pending-edit actions pinned to the bottom of the content column, on the inverted
// surface so it reads as a different layer asking for a decision.
export { ActionBar, type ActionBarProps } from "./ActionBar";
export { Toaster, toast, type ToastOptions } from "./Toast";

// Navigation
export { NavItem, type NavItemProps } from "./NavItem";
// The sections of one page as a scannable rail with per-section marks, where `Tabs`
// are peers and `NavItem` is a route.
export {
  SectionRail,
  type SectionRailGroup,
  type SectionRailItem,
  type SectionRailMarkTone,
  type SectionRailProps,
} from "./SectionRail";
// One block of a long settings page: a titled card a rail can link to.
export { SectionCard, type SectionCardProps } from "./SectionCard";
// A switchable thing as a row with an icon tile, for tools, apps and knowledge bases.
export { OptionRow, type OptionRowProps } from "./OptionRow";
// A pill that is on or off, for picking several from a short set such as weekdays.
export { ToggleChip, type ToggleChipProps } from "./ToggleChip";
// Two read-only pictures that follow the controls beside them: a window of hours in a
// day, and an ordered run of steps.
export { HoursStrip, type HoursStripProps } from "./HoursStrip";
export {
  SegmentStrip,
  type Segment,
  type SegmentStripProps,
  type SegmentTone,
} from "./SegmentStrip";
// A link that leaves the product. Separate from `ButtonLink` and `NavItem`, which
// both navigate inside the app through the router's own link component: this one
// owns the `target`/`rel` pairing that makes an outbound link safe, so no feature
// file has to remember `noopener`.
export {
  ExternalLink,
  type ExternalLinkProps,
  type ExternalLinkSize,
  type ExternalLinkTone,
} from "./ExternalLink";
// The trail from a section to the current page, shown in the header.
export { Breadcrumbs, type BreadcrumbItem, type BreadcrumbsProps } from "./Breadcrumbs";
// A shortcut's key cap, for hints beside a control.
export { Kbd, type KbdProps } from "./Kbd";
export { SearchTrigger, type SearchTriggerProps } from "./SearchTrigger";
export { ActionTile, type ActionTileProps } from "./ActionTile";
// A link to elsewhere in the product, for a page that has lost the person. `ActionTile`
// adds something; this goes somewhere.
export { LinkTile, type LinkTileProps } from "./LinkTile";
export { Tabs, TabPanel, type TabsProps, type TabPanelProps, type TabDefinition } from "./Tabs";

// Names, facts and live state
//
// `Tag` names a thing; a `Button` with the `chip` variant is the same pill when pressing it
// does something. `LiveDot` is the pulsing teal dot for anything happening now, and `LiveCard` is the
// teal card that lists such things. `FormSection` numbers the parts of one long form in
// a single card, and `FactList` restates a choice as glyph, name and value.
export { Tag, type TagProps, type TagSize } from "./Tag";
export { LiveDot, type LiveDotProps } from "./LiveDot";
export { LiveCard, type LiveCardProps } from "./LiveCard";
export { FormSection, type FormSectionProps } from "./FormSection";
export { FactList, type FactListItem, type FactListProps } from "./FactList";

// Typography
export { Text, type TextProps, type TextSize, type TextWeight, type TextTone } from "./Text";
// A link in body text or a table cell, rendering the caller's element so a route
// inside the app keeps client-side navigation. `ExternalLink` is the counterpart
// for a destination outside the product, where `target`/`rel` is the point.
export {
  TextLink,
  type TextLinkLayer,
  type TextLinkProps,
  type TextLinkTone,
  type TextLinkVariant,
} from "./TextLink";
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
// An icon button that navigates, so it is an anchor with the button's appearance.
export { IconLink, type IconLinkProps } from "./IconLink";
// For a control that opens something and shows a composite of its current state,
// which is the one shape `Button` cannot express without being restyled.
export { TriggerButton, type TriggerButtonProps } from "./TriggerButton";

// Form controls
export { Input, type InputProps, type InputSize, type InputTone } from "./Input";
// A password `Input` with a show/hide toggle. Separate from `Input` because the
// visibility state and the toggle's name belong to this one field type.
export { PasswordInput, type PasswordInputProps } from "./PasswordInput";
export { Textarea, type TextareaProps, type TextareaSize } from "./Textarea";
// A textarea that marks the `{variables}` a call fills in, for a prompt or a greeting.
export { HighlightedTextarea, type HighlightedTextareaProps } from "./HighlightedTextarea";
export { Select, type SelectProps, type SelectSize } from "./Select";
// Several values from a short list, in one field. For a long, searchable list a
// combobox would be the next step; this is the check-row list under a trigger.
export { MultiSelect, type MultiSelectOption, type MultiSelectProps } from "./MultiSelect";
// A value to copy elsewhere: a webhook URL for another product's settings, or an
// invite link to hand to someone.
export { CopyField, type CopyFieldProps } from "./CopyField";
export { Checkbox, type CheckboxProps, type CheckboxSize } from "./Checkbox";
export { Switch, type SwitchProps, type SwitchSize } from "./Switch";
export { Slider, type SliderProps } from "./Slider";
export { RadioGroup, type RadioGroupProps, type RadioOption } from "./RadioGroup";
// A set of short values entered one at a time. Separate from `Input` because a
// comma-separated string is the wrong model for a set: the user cannot see the
// members, and removing one means cursor work rather than a click.
export { TagInput, type TagInputProps, type TagInputSize } from "./TagInput";
// A file picker. Separate from `Input`, whose text-entry types have nothing in
// common with a control whose button lives in the shadow DOM and cannot be
// restyled: the native input stays focusable and labelled while a `Button`
// triggers it.
export { FileInput, type FileInputProps } from "./FileInput";

// Form structure
export { Form, type FormProps } from "./Form";
export { Field, type FieldProps, type FieldControlProps } from "./Field";
export { Fieldset, type FieldsetProps } from "./Fieldset";
export { Label, type LabelProps, type LabelSize } from "./Label";
export { HelpText, type HelpTextProps, type HelpTextTone } from "./HelpText";

// Accessibility
export { VisuallyHidden, type VisuallyHiddenProps } from "./VisuallyHidden";
export { SkipLink, type SkipLinkProps } from "./SkipLink";

// Tools and settings
//
// Route-level section links, a glyph tile, a pressable catalog entry, a preformatted block
// and the destructive-action panel.
export { LinkTabs, type LinkTabItem, type LinkTabsProps } from "./LinkTabs";
export { IconTile, type IconTileProps } from "./IconTile";
export { CatalogTile, type CatalogTileProps } from "./CatalogTile";
export { CodeBlock, type CodeBlockProps } from "./CodeBlock";
export { DangerZone, type DangerZoneProps } from "./DangerZone";
export { SeriesSwatch, type SeriesSwatchProps } from "./SeriesSwatch";
export { ScrollPanel, type ScrollPanelProps } from "./ScrollPanel";
export { AddCard, type AddCardProps } from "./AddCard";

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
  TranscriptList,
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
  type TranscriptListProps,
  type TranscriptRole,
  type TranscriptTurnProps,
  type TranscriptViewProps,
  type VoiceOrbProps,
  type VoiceOrbSize,
  type WaveformScrubberProps,
} from "./voice";

// Agent builder v2
//
// Each stream appends its own primitives under its own marker, so concurrent edits never
// touch the same lines.

// -- voice library primitives
// A voice's face, the round control that plays it, the bars that show it speaking, and the
// two ways to list voices: as rows in a long list and as tiles in a short row of suggestions.
export { VoiceAvatar, type VoiceAvatarProps, type VoiceAvatarSize } from "./VoiceAvatar";
export { PlayButton, type PlayButtonProps, type PlayButtonState } from "./PlayButton";
export { BarVisualizer, type BarVisualizerProps } from "./BarVisualizer";
export { VoiceRow, type VoiceRowProps } from "./VoiceRow";
export { VoiceTile, type VoiceTileProps } from "./VoiceTile";
export { ScrollRegion, type ScrollRegionProps } from "./ScrollRegion";

// -- stack primitives
// The first letter of a name in a square; one pill chosen from a short row; a search field
// over a scrolling list in a panel that opens from a button, with the rows that go in it;
// the actions pinned to the bottom of a drawer; and rows divided by hairlines inside a card.
export { MonogramTile, type MonogramTileProps, type MonogramTileSize } from "./MonogramTile";
export { RuleList, type RuleListProps } from "./RuleList";
export { ChoiceChips, type ChoiceChip, type ChoiceChipsProps } from "./ChoiceChips";
export { PickerPopover, type PickerPopoverProps } from "./PickerPopover";
export { PickerOption, type PickerOptionProps } from "./PickerOption";
export { SheetFooter, type SheetFooterProps } from "./SheetFooter";

// -- advanced settings primitives
// A card whose header opens it and keeps a state in view; the sunken surface a drawer's
// stack of cards sits on; and the line under a setting that offers to put it back.
export { CollapsibleCard, type CollapsibleCardProps } from "./CollapsibleCard";
export { SheetBody, type SheetBodyProps } from "./SheetBody";
export { SettingReset, type SettingResetProps } from "./SettingReset";

// -- create page primitives
// One choice from a short set as equal tiles with a glyph over a name, and a long form
// beside a summary that stays in view while it scrolls.
export { ChoiceTiles, type ChoiceTile, type ChoiceTilesProps } from "./ChoiceTiles";
export { SplitLayout, type SplitLayoutProps } from "./SplitLayout";
