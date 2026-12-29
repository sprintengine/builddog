// The components of the catalogue builddog/catalog/11, as builder functions for a
// layout that a worker writes (layout.ts), and the arguments of each of its
// functions. Generated from the catalogue's A2UI document by
// test/surface-builders.codegen.ts: never edit it by hand. Run
// `UPDATE_EXTENSION_REFERENCE=1 npx vitest run packages/extension-sdk/test/generated-reference.test.ts`
// to write it again.

import type { SurfaceDataBinding } from '../components/types.js'
import type { JsonValue } from '../json-value.js'
import {
  component,
  type Dynamic,
  type SurfaceActionInput,
  type SurfaceBuilder,
  type SurfaceCheckableProps,
  type SurfaceChildren,
  type SurfaceCommonProps,
  type SurfaceMixedContent,
  type SurfaceTextContent,
} from './layout.js'

export type TreeItem = {
  key: string
  label: string
  description?: string
  icon?: string
  disabled?: boolean
  hasChildren?: boolean
  children?: ReadonlyArray<TreeItem>
}

export type TimelineItem = {
  key: string
  title: string
  description?: string
  icon?: string
  kind?: 'step' | 'note' | 'branch'
  branch?: string
  state?: 'pending' | 'running' | 'done' | 'failed' | 'abandoned'
  added?: number
  removed?: number
  startedAt?: number
  endedAt?: number
}

export type StackProps = SurfaceCommonProps & {
  gap?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  align?: Dynamic<'start' | 'center' | 'end' | 'stretch'>
  children?: SurfaceChildren
}
/** Since catalogue 1. */
export const Stack: SurfaceBuilder<StackProps> = component('Stack')

export type RowProps = SurfaceCommonProps & {
  gap?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  align?: Dynamic<'start' | 'center' | 'end' | 'stretch'>
  justify?: Dynamic<'start' | 'center' | 'end' | 'between'>
  wrap?: Dynamic<boolean>
  children?: SurfaceChildren
}
/** Since catalogue 1. */
export const Row: SurfaceBuilder<RowProps> = component('Row')

export type TextProps = SurfaceCommonProps & {
  tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
  muted?: Dynamic<boolean>
  size?: Dynamic<'xs' | 'sm' | 'md'>
  weight?: Dynamic<'regular' | 'medium' | 'semibold'>
  truncate?: Dynamic<boolean>
  /** The text that it holds; JSX children do as well. */
  text?: Dynamic<string> | number
  children?: SurfaceMixedContent
}
/** Since catalogue 1. */
export const Text: SurfaceBuilder<TextProps> = component('Text')

export type HeadingProps = SurfaceCommonProps & {
  level?: Dynamic<1 | 2 | 3>
  /** The text that it holds; JSX children do as well. */
  text?: Dynamic<string> | number
  children?: SurfaceMixedContent
}
/** Since catalogue 1. */
export const Heading: SurfaceBuilder<HeadingProps> = component('Heading')

export type ButtonProps = SurfaceCommonProps &
  SurfaceCheckableProps & {
    variant?: Dynamic<'solid' | 'outline' | 'ghost'>
    tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
    size?: Dynamic<'xs' | 'sm' | 'md'>
    icon?: Dynamic<string>
    tooltip?: Dynamic<string>
    disabled?: Dynamic<boolean>
    onPress?: SurfaceActionInput
    /** The text that it holds; JSX children do as well. */
    text?: Dynamic<string> | number
    children?: SurfaceTextContent
  }
/** Since catalogue 1. */
export const Button: SurfaceBuilder<ButtonProps> = component('Button')

export type IconButtonProps = SurfaceCommonProps &
  SurfaceCheckableProps & {
    icon: Dynamic<string>
    label: Dynamic<string>
    tooltip?: Dynamic<string>
    variant?: Dynamic<'solid' | 'outline' | 'ghost'>
    tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
    size?: Dynamic<'xs' | 'sm' | 'md'>
    disabled?: Dynamic<boolean>
    onPress?: SurfaceActionInput
  }
/** Since catalogue 1. */
export const IconButton: SurfaceBuilder<IconButtonProps> = component('IconButton')

export type BadgeProps = SurfaceCommonProps & {
  tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
  /** The text that it holds; JSX children do as well. */
  text?: Dynamic<string> | number
  children?: SurfaceTextContent
}
/** Since catalogue 1. */
export const Badge: SurfaceBuilder<BadgeProps> = component('Badge')

export type CardProps = SurfaceCommonProps & {
  title?: Dynamic<string>
  description?: Dynamic<string>
  children?: SurfaceChildren
}
/** Since catalogue 1. */
export const Card: SurfaceBuilder<CardProps> = component('Card')

export type ListProps = SurfaceCommonProps & {
  label?: Dynamic<string>
  children?: SurfaceChildren
}
/** Since catalogue 1. */
export const List: SurfaceBuilder<ListProps> = component('List')

export type ListItemProps = SurfaceCommonProps & {
  title?: Dynamic<string>
  description?: Dynamic<string>
  icon?: Dynamic<string>
  current?: Dynamic<boolean>
  disabled?: Dynamic<boolean>
  onPress?: SurfaceActionInput
  children?: SurfaceChildren
}
/** Since catalogue 1. */
export const ListItem: SurfaceBuilder<ListItemProps> = component('ListItem')

export type InputProps = SurfaceCommonProps &
  SurfaceCheckableProps & {
    label: Dynamic<string>
    labelHidden?: Dynamic<boolean>
    value?: Dynamic<string>
    defaultValue?: Dynamic<string>
    placeholder?: Dynamic<string>
    type?: Dynamic<'text' | 'search' | 'password'>
    maxLength?: Dynamic<number>
    invalid?: Dynamic<boolean>
    disabled?: Dynamic<boolean>
    onChange?: SurfaceActionInput
    onSubmit?: SurfaceActionInput
  }
/** Since catalogue 1. */
export const Input: SurfaceBuilder<InputProps> = component('Input')

export type SwitchProps = SurfaceCommonProps & {
  label: Dynamic<string>
  checked?: Dynamic<boolean>
  defaultChecked?: Dynamic<boolean>
  disabled?: Dynamic<boolean>
  onChange?: SurfaceActionInput
}
/** Since catalogue 1. */
export const Switch: SurfaceBuilder<SwitchProps> = component('Switch')

export type SelectProps = SurfaceCommonProps & {
  label: Dynamic<string>
  labelHidden?: Dynamic<boolean>
  value?: Dynamic<string>
  defaultValue?: Dynamic<string>
  placeholder?: Dynamic<string>
  options: Dynamic<ReadonlyArray<{ value: string; label: string; disabled?: boolean }>>
  disabled?: Dynamic<boolean>
  onChange?: SurfaceActionInput
}
/** Since catalogue 1. */
export const Select: SurfaceBuilder<SelectProps> = component('Select')

export type SeparatorProps = SurfaceCommonProps & {
  orientation?: Dynamic<'horizontal' | 'vertical'>
}
/** Since catalogue 1. */
export const Separator: SurfaceBuilder<SeparatorProps> = component('Separator')

export type ProgressProps = SurfaceCommonProps & {
  label: Dynamic<string>
  labelHidden?: Dynamic<boolean>
  value?: Dynamic<number>
}
/** Since catalogue 1. */
export const Progress: SurfaceBuilder<ProgressProps> = component('Progress')

export type SpinnerProps = SurfaceCommonProps & {
  label: Dynamic<string>
  labelHidden?: Dynamic<boolean>
}
/** Since catalogue 1. */
export const Spinner: SurfaceBuilder<SpinnerProps> = component('Spinner')

export type EmptyStateProps = SurfaceCommonProps & {
  title: Dynamic<string>
  description?: Dynamic<string>
  icon?: Dynamic<string>
  children?: SurfaceChildren
}
/** Since catalogue 1. */
export const EmptyState: SurfaceBuilder<EmptyStateProps> = component('EmptyState')

export type LinkProps = SurfaceCommonProps & {
  href?: Dynamic<string>
  onPress?: SurfaceActionInput
  /** The text that it holds; JSX children do as well. */
  text?: Dynamic<string> | number
  children?: SurfaceTextContent
}
/** Since catalogue 1. */
export const Link: SurfaceBuilder<LinkProps> = component('Link')

export type CodeProps = SurfaceCommonProps & {
  block?: Dynamic<boolean>
  /** The text that it holds; JSX children do as well. */
  text?: Dynamic<string> | number
  children?: SurfaceTextContent
}
/** Since catalogue 1. */
export const Code: SurfaceBuilder<CodeProps> = component('Code')

export type TextareaProps = SurfaceCommonProps &
  SurfaceCheckableProps & {
    label: Dynamic<string>
    labelHidden?: Dynamic<boolean>
    value?: Dynamic<string>
    defaultValue?: Dynamic<string>
    placeholder?: Dynamic<string>
    rows?: Dynamic<number>
    maxLength?: Dynamic<number>
    invalid?: Dynamic<boolean>
    disabled?: Dynamic<boolean>
    onChange?: SurfaceActionInput
    onSubmit?: SurfaceActionInput
  }
/** Since catalogue 2. */
export const Textarea: SurfaceBuilder<TextareaProps> = component('Textarea')

export type CheckboxProps = SurfaceCommonProps & {
  label: Dynamic<string>
  description?: Dynamic<string>
  checked?: Dynamic<boolean>
  defaultChecked?: Dynamic<boolean>
  disabled?: Dynamic<boolean>
  onChange?: SurfaceActionInput
}
/** Since catalogue 2. */
export const Checkbox: SurfaceBuilder<CheckboxProps> = component('Checkbox')

export type RadioGroupProps = SurfaceCommonProps & {
  label: Dynamic<string>
  labelHidden?: Dynamic<boolean>
  value?: Dynamic<string>
  defaultValue?: Dynamic<string>
  options: Dynamic<ReadonlyArray<{ value: string; label: string; description?: string; disabled?: boolean }>>
  orientation?: Dynamic<'vertical' | 'horizontal'>
  disabled?: Dynamic<boolean>
  onChange?: SurfaceActionInput
}
/** Since catalogue 2. */
export const RadioGroup: SurfaceBuilder<RadioGroupProps> = component('RadioGroup')

export type SliderProps = SurfaceCommonProps & {
  label: Dynamic<string>
  labelHidden?: Dynamic<boolean>
  value?: Dynamic<number>
  defaultValue?: Dynamic<number>
  min?: Dynamic<number>
  max?: Dynamic<number>
  step?: Dynamic<number>
  showValue?: Dynamic<boolean>
  disabled?: Dynamic<boolean>
  onChange?: SurfaceActionInput
}
/** Since catalogue 2. */
export const Slider: SurfaceBuilder<SliderProps> = component('Slider')

export type FieldProps = SurfaceCommonProps & {
  label: Dynamic<string>
  description?: Dynamic<string>
  error?: Dynamic<string>
  required?: Dynamic<boolean>
  children?: SurfaceChildren
}
/** Since catalogue 2. */
export const Field: SurfaceBuilder<FieldProps> = component('Field')

export type TabsProps = SurfaceCommonProps & {
  label: Dynamic<string>
  value?: Dynamic<string>
  defaultValue?: Dynamic<string>
  onChange?: SurfaceActionInput
  children?: SurfaceChildren
}
/** Since catalogue 2. */
export const Tabs: SurfaceBuilder<TabsProps> = component('Tabs')

export type TabProps = SurfaceCommonProps & {
  value: Dynamic<string>
  label: Dynamic<string>
  icon?: Dynamic<string>
  disabled?: Dynamic<boolean>
  children?: SurfaceChildren
}
/** Since catalogue 2. */
export const Tab: SurfaceBuilder<TabProps> = component('Tab')

export type CollapsibleProps = SurfaceCommonProps & {
  title: Dynamic<string>
  description?: Dynamic<string>
  open?: Dynamic<boolean>
  defaultOpen?: Dynamic<boolean>
  disabled?: Dynamic<boolean>
  onChange?: SurfaceActionInput
  children?: SurfaceChildren
}
/** Since catalogue 2. */
export const Collapsible: SurfaceBuilder<CollapsibleProps> = component('Collapsible')

export type ToolbarProps = SurfaceCommonProps & {
  label: Dynamic<string>
  gap?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  children?: SurfaceChildren
}
/** Since catalogue 2. */
export const Toolbar: SurfaceBuilder<ToolbarProps> = component('Toolbar')

export type GridProps = SurfaceCommonProps & {
  columns?: Dynamic<number>
  minItemWidth?: Dynamic<'xs' | 'sm' | 'md' | 'lg'>
  gap?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  children?: SurfaceChildren
}
/** Since catalogue 2. */
export const Grid: SurfaceBuilder<GridProps> = component('Grid')

export type TableProps = SurfaceCommonProps & {
  label: Dynamic<string>
  columns: Dynamic<
    ReadonlyArray<{
      key: string
      label: string
      align?: 'start' | 'center' | 'end'
      width?: 'auto' | 'xs' | 'sm' | 'md' | 'lg'
      minWidth?: 'auto' | 'xs' | 'sm' | 'md'
      hideBelow?: 'sm' | 'md'
      sortable?: boolean
    }>
  >
  rows: Dynamic<
    ReadonlyArray<{
      key: string
      cells: Readonly<
        Record<
          string,
          string | number | boolean | null | { type: 'relative'; at: number; format?: 'long' | 'short' | 'duration' }
        >
      >
      disabled?: boolean
    }>
  >
  sort?: Dynamic<{ column: string; direction: 'asc' | 'desc' }>
  selectionMode?: Dynamic<'none' | 'single' | 'multiple'>
  selected?: Dynamic<ReadonlyArray<string>>
  defaultSelected?: Dynamic<ReadonlyArray<string>>
  hasMore?: Dynamic<boolean>
  loading?: Dynamic<boolean>
  emptyText?: Dynamic<string>
  maxHeight?: Dynamic<'sm' | 'md' | 'lg' | 'none'>
  onSortChange?: SurfaceActionInput
  onSelectionChange?: SurfaceActionInput
  onRowAction?: SurfaceActionInput
  onLoadMore?: SurfaceActionInput
}
/** Since catalogue 2. */
export const Table: SurfaceBuilder<TableProps> = component('Table')

export type TreeProps = SurfaceCommonProps & {
  label: Dynamic<string>
  items: Dynamic<ReadonlyArray<TreeItem>>
  selected?: Dynamic<string>
  defaultSelected?: Dynamic<string>
  expanded?: Dynamic<ReadonlyArray<string>>
  defaultExpanded?: Dynamic<ReadonlyArray<string>>
  maxHeight?: Dynamic<'sm' | 'md' | 'lg' | 'none'>
  onSelect?: SurfaceActionInput
  onToggle?: SurfaceActionInput
  onAction?: SurfaceActionInput
}
/** Since catalogue 2. */
export const Tree: SurfaceBuilder<TreeProps> = component('Tree')

export type MarkdownProps = SurfaceCommonProps & {
  content: Dynamic<string>
}
/** Since catalogue 2. */
export const Markdown: SurfaceBuilder<MarkdownProps> = component('Markdown')

export type CodeViewProps = SurfaceCommonProps & {
  code: Dynamic<string>
  language?: Dynamic<string>
  label?: Dynamic<string>
  lineNumbers?: Dynamic<boolean>
  wrap?: Dynamic<boolean>
  maxHeight?: Dynamic<'sm' | 'md' | 'lg' | 'none'>
}
/** Since catalogue 2. */
export const CodeView: SurfaceBuilder<CodeViewProps> = component('CodeView')

export type ImageProps = SurfaceCommonProps & {
  src: Dynamic<string>
  alt: Dynamic<string>
  size?: Dynamic<'xs' | 'sm' | 'md' | 'lg' | 'full'>
  fit?: Dynamic<'contain' | 'cover'>
  rounded?: Dynamic<boolean>
}
/** Since catalogue 2. */
export const Image: SurfaceBuilder<ImageProps> = component('Image')

export type KeyValueProps = SurfaceCommonProps & {
  label?: Dynamic<string>
  items: Dynamic<
    ReadonlyArray<{
      label: string
      value: string | number | boolean | null
      tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
      code?: boolean
    }>
  >
}
/** Since catalogue 2. */
export const KeyValue: SurfaceBuilder<KeyValueProps> = component('KeyValue')

export type CalloutProps = SurfaceCommonProps & {
  tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
  title?: Dynamic<string>
  icon?: Dynamic<string>
  children?: SurfaceChildren
}
/** Since catalogue 2. */
export const Callout: SurfaceBuilder<CalloutProps> = component('Callout')

export type SkeletonProps = SurfaceCommonProps & {
  shape?: Dynamic<'text' | 'block' | 'circle'>
  lines?: Dynamic<number>
  label?: Dynamic<string>
}
/** Since catalogue 2. */
export const Skeleton: SurfaceBuilder<SkeletonProps> = component('Skeleton')

export type RelativeTimeProps = SurfaceCommonProps & {
  at: Dynamic<number>
  format?: Dynamic<'long' | 'short' | 'duration'>
  tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
  muted?: Dynamic<boolean>
}
/** Since catalogue 3. */
export const RelativeTime: SurfaceBuilder<RelativeTimeProps> = component('RelativeTime')

export type BoxProps = SurfaceCommonProps & {
  direction?: Dynamic<'row' | 'column'>
  gap?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  padding?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  paddingX?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  paddingY?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  margin?: Dynamic<'none' | 'xs' | 'sm' | 'md' | 'lg'>
  align?: Dynamic<'start' | 'center' | 'end' | 'stretch'>
  justify?: Dynamic<'start' | 'center' | 'end' | 'between'>
  wrap?: Dynamic<boolean>
  grow?: Dynamic<boolean>
  shrink?: Dynamic<boolean>
  width?: Dynamic<number | string>
  height?: Dynamic<number | string>
  minWidth?: Dynamic<number | string>
  minHeight?: Dynamic<number | string>
  maxWidth?: Dynamic<number | string>
  maxHeight?: Dynamic<number | string>
  columns?: Dynamic<number>
  scroll?: Dynamic<'x' | 'y' | 'both'>
  border?: Dynamic<boolean | 'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
  radius?: Dynamic<'none' | 'sm' | 'md' | 'lg' | 'full'>
  background?: Dynamic<'none' | 'muted' | 'card' | 'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
  children?: SurfaceChildren
}
/** Since catalogue 4. */
export const Box: SurfaceBuilder<BoxProps> = component('Box')

export type BoardProps = SurfaceCommonProps & {
  label: Dynamic<string>
  layout?: Dynamic<'lanes' | 'list'>
  onMove?: SurfaceActionInput
  children?: SurfaceChildren
}
/** Since catalogue 5. */
export const Board: SurfaceBuilder<BoardProps> = component('Board')

export type LaneProps = SurfaceCommonProps & {
  laneId: Dynamic<string>
  title: Dynamic<string>
  count?: Dynamic<number>
  icon?: Dynamic<string>
  emptyText?: Dynamic<string>
  acceptsDrop?: Dynamic<boolean>
  defaultOpen?: Dynamic<boolean>
  children?: SurfaceChildren
}
/** Since catalogue 5. */
export const Lane: SurfaceBuilder<LaneProps> = component('Lane')

export type LaneFootProps = SurfaceCommonProps & {
  children?: SurfaceChildren
}
/** Since catalogue 5. */
export const LaneFoot: SurfaceBuilder<LaneFootProps> = component('LaneFoot')

export type BoardCardProps = SurfaceCommonProps & {
  cardId: Dynamic<string>
  title: Dynamic<string>
  description?: Dynamic<string>
  selected?: Dynamic<boolean>
  draggable?: Dynamic<boolean>
  onPress?: SurfaceActionInput
  /** The text that it holds; JSX children do as well. */
  text?: Dynamic<string> | number
  children?: SurfaceMixedContent
}
/** Since catalogue 5. */
export const BoardCard: SurfaceBuilder<BoardCardProps> = component('BoardCard')

export type AgentIconProps = SurfaceCommonProps & {
  cli: Dynamic<string>
  model?: Dynamic<string>
}
/** Since catalogue 5. */
export const AgentIcon: SurfaceBuilder<AgentIconProps> = component('AgentIcon')

export type IconProps = SurfaceCommonProps & {
  name: Dynamic<string>
  label?: Dynamic<string>
  tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
}
/** Since catalogue 5. */
export const Icon: SurfaceBuilder<IconProps> = component('Icon')

export type StackedProgressProps = SurfaceCommonProps & {
  label: Dynamic<string>
  labelHidden?: Dynamic<boolean>
  done: Dynamic<number>
  inReview?: Dynamic<number>
  inProgress?: Dynamic<number>
  remaining?: Dynamic<number>
}
/** Since catalogue 5. */
export const StackedProgress: SurfaceBuilder<StackedProgressProps> = component('StackedProgress')

export type AgentPickerProps = SurfaceCommonProps & {
  label: Dynamic<string>
  cli?: Dynamic<string>
  model?: Dynamic<string>
  effort?: Dynamic<string>
  disabled?: Dynamic<boolean>
  onChange?: SurfaceActionInput
}
/** Since catalogue 6. */
export const AgentPicker: SurfaceBuilder<AgentPickerProps> = component('AgentPicker')

export type MenuProps = SurfaceCommonProps & {
  label: Dynamic<string>
  open?: SurfaceDataBinding
  onOpenChange?: SurfaceActionInput
  children?: SurfaceChildren
}
/** Since catalogue 6. */
export const Menu: SurfaceBuilder<MenuProps> = component('Menu')

export type MenuItemProps = SurfaceCommonProps &
  SurfaceCheckableProps & {
    label: Dynamic<string>
    icon?: Dynamic<string>
    tone?: Dynamic<'neutral' | 'danger'>
    disabled?: Dynamic<boolean>
    onSelect?: SurfaceActionInput
  }
/** Since catalogue 6. */
export const MenuItem: SurfaceBuilder<MenuItemProps> = component('MenuItem')

export type DialogProps = SurfaceCommonProps & {
  title: Dynamic<string>
  open: SurfaceDataBinding
  onClose?: SurfaceActionInput
  confirmLabel?: Dynamic<string>
  confirmTone?: Dynamic<'accent' | 'danger'>
  onConfirm?: SurfaceActionInput
  cancelLabel?: Dynamic<string>
  children?: SurfaceChildren
}
/** Since catalogue 6. */
export const Dialog: SurfaceBuilder<DialogProps> = component('Dialog')

export type DrawerProps = SurfaceCommonProps & {
  title: Dynamic<string>
  open: SurfaceDataBinding
  placement?: Dynamic<'over' | 'beside'>
  onClose?: SurfaceActionInput
  children?: SurfaceChildren
}
/** Since catalogue 6. */
export const Drawer: SurfaceBuilder<DrawerProps> = component('Drawer')

export type DateTimeInputProps = SurfaceCommonProps &
  SurfaceCheckableProps & {
    label: Dynamic<string>
    labelHidden?: Dynamic<boolean>
    value?: Dynamic<number | null>
    defaultValue?: Dynamic<number | null>
    min?: Dynamic<number>
    max?: Dynamic<number>
    invalid?: Dynamic<boolean>
    disabled?: Dynamic<boolean>
    onChange?: SurfaceActionInput
  }
/** Since catalogue 6. */
export const DateTimeInput: SurfaceBuilder<DateTimeInputProps> = component('DateTimeInput')

export type ChartProps = SurfaceCommonProps & {
  label: Dynamic<string>
  kind?: Dynamic<'line' | 'area' | 'bar'>
  stacked?: Dynamic<boolean>
  data: Dynamic<ReadonlyArray<Readonly<Record<string, string | number | null>>>>
  x: Dynamic<string>
  series: Dynamic<ReadonlyArray<{ key: string; label: string }>>
  unit?: Dynamic<string>
  height?: Dynamic<'sm' | 'md' | 'lg'>
  scaleGroup?: Dynamic<string>
}
/** Since catalogue 8. */
export const Chart: SurfaceBuilder<ChartProps> = component('Chart')

export type StatProps = SurfaceCommonProps & {
  label: Dynamic<string>
  value: Dynamic<string | number>
  unit?: Dynamic<string>
  change?: Dynamic<number | string>
  tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
  caption?: Dynamic<string>
}
/** Since catalogue 8. */
export const Stat: SurfaceBuilder<StatProps> = component('Stat')

export type SparklineProps = SurfaceCommonProps & {
  label: Dynamic<string>
  values: Dynamic<ReadonlyArray<number | null>>
  area?: Dynamic<boolean>
  tone?: Dynamic<'neutral' | 'accent' | 'success' | 'warning' | 'danger'>
}
/** Since catalogue 8. */
export const Sparkline: SurfaceBuilder<SparklineProps> = component('Sparkline')

export type StepsProps = SurfaceCommonProps & {
  label: Dynamic<string>
  steps: Dynamic<
    ReadonlyArray<{
      key: string
      label: string
      state: 'pending' | 'current' | 'done' | 'failed' | 'blocked' | 'skipped'
      description?: string
    }>
  >
  orientation?: Dynamic<'vertical' | 'horizontal'>
}
/** Since catalogue 8. */
export const Steps: SurfaceBuilder<StepsProps> = component('Steps')

export type SecretFieldProps = SurfaceCommonProps & {
  label: Dynamic<string>
  name: Dynamic<string>
  sites: Dynamic<ReadonlyArray<string>>
  placeholder?: Dynamic<string>
  saved?: Dynamic<boolean>
  disabled?: Dynamic<boolean>
  onSaved: SurfaceActionInput
}
/** Since catalogue 9. */
export const SecretField: SurfaceBuilder<SecretFieldProps> = component('SecretField')

export type TimelineProps = SurfaceCommonProps & {
  label: Dynamic<string>
  items: Dynamic<ReadonlyArray<TimelineItem>>
  selected?: Dynamic<string>
  defaultSelected?: Dynamic<string>
  layout?: Dynamic<'auto' | 'list' | 'graph'>
  follow?: Dynamic<boolean>
  maxHeight?: Dynamic<'sm' | 'md' | 'lg' | 'none'>
  onSelect?: SurfaceActionInput
}
/** Since catalogue 10. */
export const Timeline: SurfaceBuilder<TimelineProps> = component('Timeline')

/** The arguments of each function of the catalogue, for `call(name, args)`. */
export type SurfaceFunctionArgs = {
  set: { path: string; value: Dynamic<JsonValue> }
  toggle: { path: string }
  clear: { path: string }
  required: { value: Dynamic<JsonValue> }
  regex: { value: Dynamic<string>; pattern: string }
  length: { value: Dynamic<string>; min?: number; max?: number }
  numeric: { value: Dynamic<number>; min?: number; max?: number }
  email: { value: Dynamic<string> }
  and: { values: ReadonlyArray<Dynamic<boolean>> }
  or: { values: ReadonlyArray<Dynamic<boolean>> }
  not: { value: Dynamic<boolean> }
  equals: { a: Dynamic<JsonValue>; b: Dynamic<JsonValue> }
  includes: { list: Dynamic<JsonValue>; value: Dynamic<JsonValue> }
  formatString: { value: Dynamic<string> }
  formatNumber: { value: Dynamic<number>; decimals?: Dynamic<number>; grouping?: Dynamic<boolean> }
  formatCurrency: {
    value: Dynamic<number>
    currency: Dynamic<string>
    decimals?: Dynamic<number>
    grouping?: Dynamic<boolean>
  }
  formatDate: { value: Dynamic<JsonValue>; format: Dynamic<string> }
  pluralize: {
    value: Dynamic<number>
    zero?: Dynamic<string>
    one?: Dynamic<string>
    two?: Dynamic<string>
    few?: Dynamic<string>
    many?: Dynamic<string>
    other: Dynamic<string>
  }
  openUrl: { url: Dynamic<string> }
  openChat: { id: Dynamic<string>; workspaceId?: Dynamic<string>; item?: Dynamic<string> }
  openFile: { path: Dynamic<string>; line?: Dynamic<number>; column?: Dynamic<number>; workspaceId?: Dynamic<string> }
  quoteInChat: { id: Dynamic<string>; workspaceId?: Dynamic<string>; text: Dynamic<string> }
}
