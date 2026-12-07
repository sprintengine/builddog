// The typings of the components a components panel draws: what TypeScript
// checks a panel's JSX against. The catalogue (catalog.ts) is what Studio
// checks at run time; a test holds the two to the same prop names.

import type { ComponentIconName, ComponentTone, RelativeTimeFormat } from './catalog.js'

/** What JSX makes: plain data until Studio draws it. */
export type ComponentElement = {
  readonly $$typeof: symbol
  readonly type: unknown
  readonly props: Record<string, unknown>
  readonly key: string | undefined
}

/** What a component may hold. */
export type Child = ComponentElement | string | number | boolean | null | undefined | readonly Child[]
type Children = { children?: Child }
type Keyed = { key?: string | number | null }

export type Gap = 'none' | 'xs' | 'sm' | 'md' | 'lg'
export type Align = 'start' | 'center' | 'end' | 'stretch'
export type Justify = 'start' | 'center' | 'end' | 'between'
export type Size = 'xs' | 'sm' | 'md'
export type Variant = 'solid' | 'outline' | 'ghost'
export type MaxHeight = 'sm' | 'md' | 'lg' | 'none'
/** Any short name; one Studio does not know draws a neutral glyph. */
export type IconName = ComponentIconName | (string & {})
export type Tone = ComponentTone

export type StackProps = Children & { gap?: Gap; align?: Align }
export type RowProps = Children & { gap?: Gap; align?: Align; justify?: Justify; wrap?: boolean }
export type TextProps = Children & {
  tone?: Tone
  muted?: boolean
  size?: Size
  weight?: 'regular' | 'medium' | 'semibold'
  truncate?: boolean
}
export type HeadingProps = Children & { level?: 1 | 2 | 3 }
export type ButtonProps = Children & {
  variant?: Variant
  tone?: Tone
  size?: Size
  icon?: IconName
  tooltip?: string
  disabled?: boolean
  onPress?: () => void | Promise<void>
}
export type IconButtonProps = {
  icon: IconName
  label: string
  tooltip?: string
  variant?: Variant
  tone?: Tone
  size?: Size
  disabled?: boolean
  onPress?: () => void | Promise<void>
}
export type BadgeProps = Children & { tone?: Tone }
export type CardProps = Children & { title?: string; description?: string }
export type ListProps = Children & { label?: string }
export type ListItemProps = Children & {
  title?: string
  description?: string
  icon?: IconName
  current?: boolean
  disabled?: boolean
  onPress?: () => void | Promise<void>
}
type FieldBase = { label: string; labelHidden?: boolean; disabled?: boolean }
export type InputProps = FieldBase & {
  value?: string
  defaultValue?: string
  placeholder?: string
  type?: 'text' | 'search' | 'password'
  maxLength?: number
  invalid?: boolean
  onChange?: (value: string) => void
  onSubmit?: (value: string) => void
}
export type SwitchProps = {
  label: string
  checked?: boolean
  defaultChecked?: boolean
  disabled?: boolean
  onChange?: (checked: boolean) => void
}
export type SelectOption = { value: string; label: string; disabled?: boolean }
export type SelectProps = FieldBase & {
  value?: string
  defaultValue?: string
  placeholder?: string
  options: SelectOption[]
  onChange?: (value: string) => void
}
export type SeparatorProps = { orientation?: 'horizontal' | 'vertical' }
export type ProgressProps = { label: string; labelHidden?: boolean; value?: number }
export type SpinnerProps = { label: string; labelHidden?: boolean }
export type EmptyStateProps = Children & { title: string; description?: string; icon?: IconName }
export type LinkProps = Children & { href?: string; onPress?: () => void | Promise<void> }
export type CodeProps = Children & { block?: boolean }
export type TextareaProps = FieldBase & {
  value?: string
  defaultValue?: string
  placeholder?: string
  rows?: number
  maxLength?: number
  invalid?: boolean
  onChange?: (value: string) => void
  /** Cmd+Enter (Ctrl+Enter off macOS). */
  onSubmit?: (value: string) => void
}
export type CheckboxProps = {
  label: string
  description?: string
  checked?: boolean
  defaultChecked?: boolean
  disabled?: boolean
  onChange?: (checked: boolean) => void
}
export type RadioOption = { value: string; label: string; description?: string; disabled?: boolean }
export type RadioGroupProps = FieldBase & {
  value?: string
  defaultValue?: string
  options: RadioOption[]
  orientation?: 'vertical' | 'horizontal'
  onChange?: (value: string) => void
}
export type SliderProps = FieldBase & {
  value?: number
  defaultValue?: number
  min?: number
  max?: number
  step?: number
  showValue?: boolean
  onChange?: (value: number) => void
}
export type FieldProps = Children & { label: string; description?: string; error?: string; required?: boolean }
export type TabsProps = Children & {
  label: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
}
export type TabProps = Children & { value: string; label: string; icon?: IconName; disabled?: boolean }
export type CollapsibleProps = Children & {
  title: string
  description?: string
  open?: boolean
  defaultOpen?: boolean
  disabled?: boolean
  onChange?: (open: boolean) => void
}
export type ToolbarProps = Children & { label: string; gap?: Gap }
export type GridProps = Children & { columns?: number; minItemWidth?: 'xs' | 'sm' | 'md' | 'lg'; gap?: Gap }
export type RelativeCell = { type: 'relative'; at: number; format?: RelativeTimeFormat }
export type TableCell = string | number | boolean | null | RelativeCell
export type TableColumn = {
  key: string
  label: string
  align?: 'start' | 'center' | 'end'
  width?: 'auto' | 'xs' | 'sm' | 'md' | 'lg'
  minWidth?: 'auto' | 'xs' | 'sm' | 'md'
  hideBelow?: 'sm' | 'md'
  sortable?: boolean
}
export type TableRow = { key: string; cells: Record<string, TableCell>; disabled?: boolean }
export type TableSort = { column: string; direction: 'asc' | 'desc' }
export type TableProps = {
  label: string
  columns: TableColumn[]
  rows: TableRow[]
  sort?: TableSort
  selectionMode?: 'none' | 'single' | 'multiple'
  selected?: string[]
  defaultSelected?: string[]
  hasMore?: boolean
  loading?: boolean
  emptyText?: string
  maxHeight?: MaxHeight
  onSortChange?: (sort: TableSort) => void
  onSelectionChange?: (selection: { keys: string[] }) => void
  onRowAction?: (row: { key: string }) => void
  onLoadMore?: () => void
}
export type TreeItem = {
  key: string
  label: string
  description?: string
  icon?: IconName
  disabled?: boolean
  hasChildren?: boolean
  children?: TreeItem[]
}
export type TreeProps = {
  label: string
  items: TreeItem[]
  selected?: string
  defaultSelected?: string
  expanded?: string[]
  defaultExpanded?: string[]
  maxHeight?: MaxHeight
  onSelect?: (item: { key: string }) => void
  onToggle?: (item: { key: string; expanded: boolean }) => void
  onAction?: (item: { key: string }) => void
}
export type MarkdownProps = { content: string }
export type CodeViewProps = {
  code: string
  language?: string
  label?: string
  lineNumbers?: boolean
  wrap?: boolean
  maxHeight?: MaxHeight
}
export type ImageProps = {
  /** An image file in the extension (PNG, JPEG or WebP). */
  src: string
  alt: string
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'full'
  fit?: 'contain' | 'cover'
  rounded?: boolean
}
export type KeyValueItem = { label: string; value: string | number | boolean | null; tone?: Tone; code?: boolean }
export type KeyValueProps = { label?: string; items: KeyValueItem[] }
export type CalloutProps = Children & { tone?: Tone; title?: string; icon?: IconName }
export type SkeletonProps = { shape?: 'text' | 'block' | 'circle'; lines?: number; label?: string }
export type RelativeTimeProps = { at: number; format?: RelativeTimeFormat; tone?: Tone; muted?: boolean }
/** Pixels 0–4096, or a whole percent such as `'50%'`. */
export type BoxLength = number | `${number}%`
export type BoxProps = Children & {
  direction?: 'row' | 'column'
  gap?: Gap
  padding?: Gap
  paddingX?: Gap
  paddingY?: Gap
  margin?: Gap
  align?: Align
  justify?: Justify
  wrap?: boolean
  grow?: boolean
  shrink?: boolean
  width?: BoxLength
  height?: BoxLength
  minWidth?: BoxLength
  minHeight?: BoxLength
  maxWidth?: BoxLength
  maxHeight?: BoxLength
  columns?: number
  scroll?: 'x' | 'y' | 'both'
  border?: boolean | Tone
  radius?: 'none' | 'sm' | 'md' | 'lg' | 'full'
  background?: 'none' | 'muted' | 'card' | Tone
}

/** Props that every component takes. `visible: false` leaves the component, and what it holds, out of what is drawn. */
export type CommonProps = { visible?: boolean }

/** A catalogue component as TypeScript sees it: a function of its props. At run time it is its name. */
export type Component<P> = (props: P & Keyed & CommonProps) => ComponentElement

// Catalogue 5: a board, its lanes and cards, and the marks a card carries.

/**
 * A card moved, by a drag or by the keyboard. `index` is the card's place in
 * the destination lane once it is there, counting from 0 and leaving the card
 * itself out, so a move within one lane names the place the card ends up.
 */
export type BoardMove = { cardId: string; fromLaneId: string; toLaneId: string; index: number }
/** Holds Lane only. A board is one region with a name, and the one place a move is reported. */
export type BoardProps = Children & {
  /** The board's accessible name, which the keyboard moves say aloud. */
  label: string
  onMove?: (move: BoardMove) => void
}
/** Lives only in a Board, and holds BoardCard and LaneFoot only. */
export type LaneProps = Children & {
  id: string
  title: string
  /** Shown in the header; by default, the cards the lane holds. */
  count?: number
  icon?: IconName
  /** What an empty lane means ("Nothing waiting on you"). */
  emptyText?: string
  /** False: no card may be dropped or moved into this lane, and it dims while a card is in flight. */
  acceptsDrop?: boolean
}
/** Lives only in a Lane, under its cards and outside their scroll: one control, such as a quick-add field. */
export type LaneFootProps = Children
/**
 * Lives only in a Lane. Its children are its footer: one row that never wraps,
 * text plus Text, Code, Badge, RelativeTime, Icon and AgentIcon and no control.
 * The first Text (or the first plain text) takes the room that is left and
 * truncates, so whatever follows it sits at the end of the row. It may also
 * hold one Menu with no button, its context menu, which is not drawn in it.
 */
export type BoardCardProps = Children & {
  id: string
  title: string
  description?: string
  selected?: boolean
  /** The card can be dragged, and moved with Alt and an arrow key. */
  draggable?: boolean
  onPress?: () => void | Promise<void>
}
/** An agent runtime's mark, the model it drives in its tooltip and its accessible name. */
export type AgentIconProps = {
  /** The runtime's id, as BuildDog names it: `claude-code`, `codex`, `cursor`, `opencode`. */
  cli: string
  /** The model, as a person reads its name ("Opus 5.5"). */
  model?: string
}
/** A glyph on its own. With a `label` it is an image with that name and tooltip; without one it is decoration. */
export type IconProps = { name: IconName; label?: string; tone?: Tone }
/** How a body of work splits: done, in review, in progress and remaining, in that order. */
export type StackedProgressProps = {
  label: string
  labelHidden?: boolean
  done: number
  inReview?: number
  inProgress?: number
  remaining?: number
}

// Catalogue 6: the agent and model picker, menus, dialogs, drawers and a date and time input.

/** The choice an AgentPicker reports: a runtime, a model on it, and an effort level. */
export type AgentChoice = {
  /** The runtime's id, as BuildDog names it: `claude-code`, `codex`, `opencode`. */
  cli: string
  /** The model's id on that runtime; absent is the runtime's own default. */
  model?: string
  /** The effort level's id (`high`), when the runtime offers levels and one is set. */
  effort?: string
}
/**
 * BuildDog's own agent and model picker, the one its composer uses. BuildDog
 * lists the runtimes the machine can start a chat on and their models; the
 * panel gives the choice in force and hears the person's choice.
 */
export type AgentPickerProps = {
  /** Its accessible name ("Agent for this task"); the trigger shows the model. */
  label: string
  cli?: string
  model?: string
  effort?: string
  disabled?: boolean
  /** The person's choice. Without it the picker is disabled, since the panel would hear nothing. */
  onChange?: (choice: AgentChoice) => void
}
/**
 * A menu of actions, drawn with BuildDog's own menu. It holds MenuItems and at
 * most one Button or IconButton, which opens it: that button's `onPress` is not
 * called. A Menu with no button is the context menu of the BoardCard or
 * ListItem that holds it directly, opened by a right-click, Shift+F10 or the
 * context menu key, and the card stays one control.
 */
export type MenuProps = Children & {
  /** The menu's accessible name ("Actions for this task"). */
  label: string
  /** Whether the menu is open, when the panel holds it; BuildDog holds it when this is left out. */
  open?: boolean
  /** Called as the person opens or closes the menu, with whether it is open now. */
  onOpenChange?: (open: boolean) => void | Promise<void>
}
/** One action in a Menu. `tone="danger"` marks a destructive one. */
export type MenuItemProps = {
  label: string
  icon?: IconName
  tone?: 'neutral' | 'danger'
  /** Shown, and skipped by the keyboard. An item with no `onSelect` is disabled too. */
  disabled?: boolean
  onSelect?: () => void | Promise<void>
}
/**
 * A dialog over the panel, drawn with BuildDog's own modal and bounded by the
 * panel. Its children are its body. It is controlled: BuildDog shows it while
 * `open` is true, and Escape, the close button, a click on the scrim and the
 * cancel button all call `onClose`, after which the panel sets `open` to false.
 * `onClose` is required, as a Drawer's is, because the close button and
 * Escape are always there: a dialog that the person cannot leave would be a
 * trap in the panel. A Dialog without one is not drawn.
 */
export type DialogProps = Children & {
  title: string
  open?: boolean
  onClose: () => void
  /** The confirm button, drawn when there is both a label and an `onConfirm`. */
  confirmLabel?: string
  /** `danger` for a destructive confirm. */
  confirmTone?: 'accent' | 'danger'
  onConfirm?: () => void | Promise<void>
  /** The cancel button's label; it closes the dialog as the close button does. */
  cancelLabel?: string
}
/**
 * A drawer over the panel, drawn with BuildDog's own drawer and bounded by the
 * panel. Its title wraps, because it is content (a task's or a message's own
 * words), and its children are its body, which scrolls under the title. It is
 * controlled: Escape, the scrim and the close button all call `onClose`, after
 * which the panel sets `open` to false. Focus goes back to what opened it.
 */
/**
 * A moment, typed as a day and a time of day with BuildDog's own date field
 * and time field, in the time zone of the person's machine. The value is the
 * instant in milliseconds since 1970 UTC (what `Date.now()` and RelativeTime's
 * `at` use), or null for none, so it means the same moment wherever the worker
 * reads it. The fields set a day and a minute, so a value is on a whole minute.
 */
export type DateTimeInputProps = FieldBase & {
  value?: number | null
  defaultValue?: number | null
  /** The earliest and latest moments the person may choose; one outside them is brought to the nearer. */
  min?: number
  max?: number
  invalid?: boolean
  onChange?: (at: number | null) => void
}
export type DrawerProps = Children & {
  title: string
  open?: boolean
  onClose: () => void
}

// Catalogue 7: the data form. A panel that a worker owns is a surface in A2UI
// 1.0: a flat list of components by id, a data model, and bindings into it.
// The catalogue's A2UI document (`components.catalog.json`) is the authority on
// each component's props in this form; these are the shapes that every
// component shares.

/** A JSON Pointer into the surface's data model. A path without a leading `/` is relative to a template's item. */
export type SurfaceDataBinding = { '@path': string }
/** A call of one of the catalogue's functions, run by the client that draws the surface. */
export type SurfaceFunctionCall = { '@call': string; args?: Record<string, unknown>; catalogId?: string }
/** A value given as itself, read from the data model, or computed by a function. */
export type SurfaceDynamic<T> = T | SurfaceDataBinding | SurfaceFunctionCall
/**
 * A list drawn from an array in the data model: `componentId` is drawn once
 * for each item, with paths relative to the item. `key` is a path, relative to
 * the item, whose value identifies the item, so an item keeps its own state
 * when the array is reordered or an item is inserted before it.
 */
export type SurfaceTemplate = { componentId: string; path: string; key: string }
/** A component's children: the ids of other components, or one template. */
export type SurfaceChildList = readonly string[] | SurfaceTemplate
/**
 * What a press does: send an event to the extension's worker, with its
 * context resolved against the data model, or run a function on the client.
 */
export type SurfaceAction =
  | {
      event: {
        name: string
        context?: Record<string, SurfaceDynamic<unknown>>
        userMessage?: SurfaceDynamic<string>
      }
    }
  | { functionCall: SurfaceFunctionCall }
/** A check on a component: a failing one disables a button and marks an input as invalid. */
export type SurfaceCheck = { condition: SurfaceDataBinding | SurfaceFunctionCall; message?: string }
/** One component of a surface. Its other props are its component's, each of which may be bound. */
export type SurfaceComponent = {
  id: string
  component: string
  visible?: SurfaceDynamic<boolean>
  '@checks'?: readonly SurfaceCheck[]
  [prop: string]: unknown
}
/**
 * The functions that change the viewer's own copy of the data model at once
 * and send nothing: `set` writes a value, `toggle` flips a boolean, and
 * `clear` removes the value. A path is relative to a template's item, as a
 * binding's is.
 */
export type SurfaceClientCall =
  | { '@call': 'set'; args: { path: string; value: SurfaceDynamic<unknown> } }
  | { '@call': 'toggle'; args: { path: string } }
  | { '@call': 'clear'; args: { path: string } }
