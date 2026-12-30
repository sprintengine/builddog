# The catalogue: what a panel is made of

A surface panel (the `panels` topic) is made of BuildDog's components, from one
catalogue. Every client draws each component with its own controls, in light
and dark, with BuildDog's keyboard and focus rules, so a panel needs no HTML,
CSS or theme of its own. Props are semantic only: tones, sizes and gaps, never
classes, styles or colours.

The worker writes a layout with the builders in
`@builddog/extension-sdk/surfaces`, one for each component, typed from the
catalogue:

```ts
import { action, bind, Button, call, each, Heading, Stack, Text } from '@builddog/extension-sdk/surfaces'

Stack({
  gap: 'md',
  children: [
    Heading({ text: 'Today' }),
    Text({ muted: true, text: call('formatDate', { value: bind('/updatedAt'), format: 'EEE d MMM, HH:mm' }) }),
    Button({ text: 'Refresh', icon: 'refresh', onPress: action('refresh') }),
  ],
})
```

- **Every prop** takes a value as itself, a binding to the data
  (`bind('/path')`, or a path relative to a list's item, `bind('title')`), or
  a call of one of the catalogue's functions (`call('formatNumber', { value:
  bind('/total') })`), which the viewer works out.
- **A component that holds text** (`Text`, `Heading`, `Button`, `Badge`,
  `Link`, `Code`, `BoardCard`) takes it as `text`. A component that holds other
  components takes them as `children`: a list of builders, or one `each(path,
  key, item)` that draws `item` once for each entry of a list. `Text`,
  `Heading` and `BoardCard` take both, the text first.
- **A callback prop** (`onPress`, `onChange`, `onSelect`, `onMove`, …) takes an
  `action(name, { context })` for the worker, or one of the calls that run in
  the viewer: `set`, `toggle`, `clear`, `call('openUrl', …)`,
  `call('openChat', …)` and `call('openFile', …)`. What the control reports
  itself arrives in the action's context as `$event` (the table near the end).
- **`visible`** is taken by every component. One that is not visible is not
  drawn, and neither is anything that it holds. It is the way to show and hide
  a part of a panel by a value.
- **`id`** is taken by every component, when the id that the layout derives
  from where it stands (`root`, `root_0`, `root_0_item`) will not do. It must
  be an identifier. A Lane and a BoardCard name your own lane and card with
  `laneId` and `cardId`.
- **`checks`** are taken by a Button, an IconButton, a MenuItem, an Input, a
  Textarea and a DateTimeInput: `[{ condition, message }]`, where `condition`
  is a call. A failing check disables a button or an item, and its message
  becomes the tooltip; it marks a field as invalid.

`definePanel` checks the layout against the catalogue and throws a
`SurfaceLayoutError` that names the first component that is wrong. The
catalogue's id is `builddog/catalog/11` (`COMPONENT_CATALOG_ID`), and its A2UI
document ships as `@builddog/extension-sdk/components.catalog.json`. The types
of the builders' props are the authority on each prop.

## The shared vocabulary

`Gap` is `'none' | 'xs' | 'sm' | 'md' | 'lg'`, `Align` `'start' | 'center' |
'end' | 'stretch'`, `Justify` `'start' | 'center' | 'end' | 'between'`, `Size`
`'xs' | 'sm' | 'md'`, `Variant` `'solid' | 'outline' | 'ghost'`, `MaxHeight`
`'sm' | 'md' | 'lg' | 'none'`, `Tone` `'neutral' | 'accent' | 'success' |
'warning' | 'danger'`, `BoxLength` pixels from 0 to 4096 or a whole percent
(`'50%'`), and `RelativeTimeFormat` `'long'` ("5 minutes ago"), `'short'`
("5m ago") or `'duration'` ("5m").

`IconName` is one of `add`, `delete`, `edit`, `refresh`, `search`,
`settings`, `check`, `close`, `info`, `warning`, `error`, `open-external`,
`copy`, `download`, `play`, `stop`, `more`, `filter`, `branch`, `file`,
`folder`, `terminal`, `agent`, `link`, `rocket`, `database`, `extension`,
`chat`, `schedule`, `spark`, `lock`, `notes`, `mockup` (a design preview),
`pull-request`, `pull-request-merged`, `pull-request-closed`, and the
lifecycle glyphs `lifecycle-todo`, `lifecycle-idea`, `lifecycle-ready`,
`lifecycle-in-progress`, `lifecycle-needs-input`, `lifecycle-blocked`,
`lifecycle-paused`, `lifecycle-done`, `lifecycle-failed` and
`lifecycle-archived`. The pull request and lifecycle glyphs draw in their
state's colour unless a `tone` says otherwise. Any other name draws the
neutral extension mark, with a warning.

## Every component

Every prop below may also be bound or computed. `action` is a callback prop,
as above. `binding under /view` is a path of the viewer's own data that the
component writes itself as the person opens and closes it.

| Component | Catalogue | Holds | Props |
| --- | --- | --- | --- |
| `Stack` | 1 | any component | `gap?: Gap` · `align?: Align` |
| `Row` | 1 | any component | `gap?: Gap` · `align?: Align` · `justify?: Justify` · `wrap?: boolean` |
| `Text` | 1 | text, Text, Link, Code, Badge, RelativeTime, Icon, AgentIcon | `tone?: Tone` · `muted?: boolean` · `size?: Size` · `weight?: 'regular' \| 'medium' \| 'semibold'` · `truncate?: boolean` |
| `Heading` | 1 | text, Text, Link, Code, Badge, RelativeTime, Icon, AgentIcon | `level?: 1 \| 2 \| 3` |
| `Button` | 1 | text | `variant?: Variant` · `tone?: Tone` · `size?: Size` · `icon?: IconName` · `tooltip?: string` · `disabled?: boolean` · `onPress?: action` |
| `IconButton` | 1 | nothing | `icon: IconName` · `label: string` · `tooltip?: string` · `variant?: Variant` · `tone?: Tone` · `size?: Size` · `disabled?: boolean` · `onPress?: action` |
| `Badge` | 1 | text | `tone?: Tone` |
| `Card` | 1 | any component | `title?: string` · `description?: string` |
| `List` | 1 | ListItem only | `label?: string` |
| `ListItem` | 1 | any component | `title?: string` · `description?: string` · `icon?: IconName` · `current?: boolean` · `disabled?: boolean` · `onPress?: action` |
| `Input` | 1 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `placeholder?: string` · `type?: 'text' \| 'search' \| 'password'` · `maxLength?: number` · `invalid?: boolean` · `disabled?: boolean` · `onChange?: action` · `onSubmit?: action` |
| `Switch` | 1 | nothing | `label: string` · `checked?: boolean` · `defaultChecked?: boolean` · `disabled?: boolean` · `onChange?: action` |
| `Select` | 1 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `placeholder?: string` · `options: SelectOption[]` · `disabled?: boolean` · `onChange?: action` |
| `Separator` | 1 | nothing | `orientation?: 'horizontal' \| 'vertical'` |
| `Progress` | 1 | nothing | `label: string` · `labelHidden?: boolean` · `value?: number` |
| `Spinner` | 1 | nothing | `label: string` · `labelHidden?: boolean` |
| `EmptyState` | 1 | any component | `title: string` · `description?: string` · `icon?: IconName` |
| `Link` | 1 | text | `href?: string` · `onPress?: action` |
| `Code` | 1 | text | `block?: boolean` |
| `Textarea` | 2 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `placeholder?: string` · `rows?: number` · `maxLength?: number` · `invalid?: boolean` · `disabled?: boolean` · `onChange?: action` · `onSubmit?: action` |
| `Checkbox` | 2 | nothing | `label: string` · `description?: string` · `checked?: boolean` · `defaultChecked?: boolean` · `disabled?: boolean` · `onChange?: action` |
| `RadioGroup` | 2 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `options: RadioOption[]` · `orientation?: 'vertical' \| 'horizontal'` · `disabled?: boolean` · `onChange?: action` |
| `Slider` | 2 | nothing | `label: string` · `labelHidden?: boolean` · `value?: number` · `defaultValue?: number` · `min?: number` · `max?: number` · `step?: number` · `showValue?: boolean` · `disabled?: boolean` · `onChange?: action` |
| `Field` | 2 | any component | `label: string` · `description?: string` · `error?: string` · `required?: boolean` |
| `Tabs` | 2 | Tab only | `label: string` · `value?: string` · `defaultValue?: string` · `onChange?: action` |
| `Tab` | 2 | any component | `value: string` · `label: string` · `icon?: IconName` · `disabled?: boolean` |
| `Collapsible` | 2 | any component | `title: string` · `description?: string` · `open?: boolean` · `defaultOpen?: boolean` · `disabled?: boolean` · `onChange?: action` |
| `Toolbar` | 2 | any component | `label: string` · `gap?: Gap` |
| `Grid` | 2 | any component | `columns?: number` · `minItemWidth?: 'xs' \| 'sm' \| 'md' \| 'lg'` · `gap?: Gap` |
| `Table` | 2 | nothing | `label: string` · `columns: TableColumn[]` · `rows: TableRow[]` · `sort?: TableSort` · `selectionMode?: 'none' \| 'single' \| 'multiple'` · `selected?: string[]` · `defaultSelected?: string[]` · `hasMore?: boolean` · `loading?: boolean` · `emptyText?: string` · `maxHeight?: MaxHeight` · `onSortChange?: action` · `onSelectionChange?: action` · `onRowAction?: action` · `onLoadMore?: action` |
| `Tree` | 2 | nothing | `label: string` · `items: TreeItem[]` · `selected?: string` · `defaultSelected?: string` · `expanded?: string[]` · `defaultExpanded?: string[]` · `maxHeight?: MaxHeight` · `onSelect?: action` · `onToggle?: action` · `onAction?: action` |
| `Markdown` | 2 | nothing | `content: string` |
| `CodeView` | 2 | nothing | `code: string` · `language?: string` · `label?: string` · `lineNumbers?: boolean` · `wrap?: boolean` · `maxHeight?: MaxHeight` |
| `Image` | 2 | nothing | `src: string` · `alt: string` · `size?: 'xs' \| 'sm' \| 'md' \| 'lg' \| 'full'` · `fit?: 'contain' \| 'cover'` · `rounded?: boolean` |
| `KeyValue` | 2 | nothing | `label?: string` · `items: KeyValueItem[]` |
| `Callout` | 2 | any component | `tone?: Tone` · `title?: string` · `icon?: IconName` |
| `Skeleton` | 2 | nothing | `shape?: 'text' \| 'block' \| 'circle'` · `lines?: number` · `label?: string` |
| `RelativeTime` | 3 | nothing | `at: number` · `format?: RelativeTimeFormat` · `tone?: Tone` · `muted?: boolean` |
| `Box` | 4 | any component | `direction?: 'row' \| 'column'` · `gap?: Gap` · `padding?: Gap` · `paddingX?: Gap` · `paddingY?: Gap` · `margin?: Gap` · `align?: Align` · `justify?: Justify` · `wrap?: boolean` · `grow?: boolean` · `shrink?: boolean` · `width?: BoxLength` · `height?: BoxLength` · `minWidth?: BoxLength` · `minHeight?: BoxLength` · `maxWidth?: BoxLength` · `maxHeight?: BoxLength` · `columns?: number` · `scroll?: 'x' \| 'y' \| 'both'` · `border?: boolean \| Tone` · `radius?: 'none' \| 'sm' \| 'md' \| 'lg' \| 'full'` · `background?: 'none' \| 'muted' \| 'card' \| Tone` |
| `Board` | 5 | Lane only | `label: string` · `layout?: 'lanes' \| 'list'` · `onMove?: action` |
| `Lane` | 5 | BoardCard and LaneFoot only | `laneId: string` · `title: string` · `count?: number` · `icon?: IconName` · `emptyText?: string` · `acceptsDrop?: boolean` · `defaultOpen?: boolean` |
| `LaneFoot` | 5 | any component | none |
| `BoardCard` | 5 | text, Text, Code, Badge, RelativeTime, Icon, AgentIcon, and from catalogue 6 one Menu | `cardId: string` · `title: string` · `description?: string` · `selected?: boolean` · `draggable?: boolean` · `onPress?: action` |
| `AgentIcon` | 5 | nothing | `cli: string` · `model?: string` |
| `Icon` | 5 | nothing | `name: IconName` · `label?: string` · `tone?: Tone` |
| `StackedProgress` | 5 | nothing | `label: string` · `labelHidden?: boolean` · `done: number` · `inReview?: number` · `inProgress?: number` · `remaining?: number` |
| `AgentPicker` | 6 | nothing | `label: string` · `cli?: string` · `model?: string` · `effort?: string` · `disabled?: boolean` · `onChange?: action` |
| `Dialog` | 6 | any component | `title: string` · `open: binding under /view` · `onClose?: action` · `confirmLabel?: string` · `confirmTone?: 'accent' \| 'danger'` · `onConfirm?: action` · `cancelLabel?: string` |
| `Drawer` | 6 | any component | `title: string` · `open: binding under /view` · `placement?: 'over' \| 'beside'` · `onClose?: action` |
| `DateTimeInput` | 6 | nothing | `label: string` · `labelHidden?: boolean` · `value?: number \| null` · `defaultValue?: number \| null` · `min?: number` · `max?: number` · `invalid?: boolean` · `disabled?: boolean` · `onChange?: action` |
| `Menu` | 6 | MenuItem, and one Button or IconButton | `label: string` · `open?: binding under /view` · `onOpenChange?: action` |
| `MenuItem` | 6 | nothing | `label: string` · `icon?: IconName` · `tone?: 'neutral' \| 'danger'` · `disabled?: boolean` · `onSelect?: action` |
| `Chart` | 8 | nothing | `label: string` · `kind?: 'line' \| 'area' \| 'bar'` · `stacked?: boolean` · `data: ChartRecord[]` · `x: string` · `series: ChartSeries[]` · `unit?: string` · `height?: 'sm' \| 'md' \| 'lg'` · `scaleGroup?: string` |
| `Stat` | 8 | nothing | `label: string` · `value: string \| number` · `unit?: string` · `change?: number \| string` · `tone?: Tone` · `caption?: string` |
| `Sparkline` | 8 | nothing | `label: string` · `values: (number \| null)[]` · `area?: boolean` · `tone?: Tone` |
| `Steps` | 8 | nothing | `label: string` · `steps: Step[]` · `orientation?: 'vertical' \| 'horizontal'` |
| `SecretField` | 9 | nothing | `label: string` · `name: string` · `sites: string[]` · `placeholder?: string` · `saved?: boolean` · `disabled?: boolean` · `onSaved: action` |
| `Timeline` | 10 | nothing | `label: string` · `items: TimelineItem[]` · `selected?: string` · `defaultSelected?: string` · `layout?: 'auto' \| 'list' \| 'graph'` · `follow?: boolean` · `maxHeight?: MaxHeight` · `onSelect?: action` |

More of the shapes, as BuildDog checks them:

- `SelectOption` is `{ value, label, disabled? }`; `RadioOption` adds
  `description?`. `TableColumn` is `{ key, label, align?, width?, minWidth?,
  hideBelow?: 'sm' | 'md', sortable? }` (a column with `hideBelow` drops out
  below 360 or 480 pixels); `TableRow` is `{ key, cells, disabled? }`, a cell
  being text, a number, a boolean, null, or `{ type: 'relative', at, format?
  }`; `TableSort` is `{ column, direction: 'asc' | 'desc' }`. `TreeItem` is
  `{ key, label, description?, icon?, disabled?, hasChildren?, children? }`.
  `KeyValueItem` is `{ label, value, tone?, code? }`.
- `ChartRecord` is an object of fields, each text, a number or null.
  `ChartSeries` is `{ key, label }`, at most 8 of them, each key once. `Step`
  is `{ key, label, state, description? }`, its state one of `pending`,
  `current`, `done`, `failed`, `blocked` and `skipped`, and a `Steps` holds at
  most 100.
- `TimelineItem` is `{ key, title, description?, icon?, kind?, branch?, state?,
  added?, removed?, startedAt?, endedAt? }`. Its `kind` is one of `step` (the
  default), `note` and `branch`, its `state` one of `pending`, `running`,
  `done`, `failed` and `abandoned`, and its times are milliseconds since 1970
  UTC. Each key is used once.
- `Progress`'s `value` is 0 to 100 (none: it runs without an end); `Grid` and
  `Box` take 1 to 6 `columns`; `Textarea`'s `rows` is 2 to 20; `Skeleton`'s
  `lines` 1 to 10.
- A `Slider` has at most 1001 stops: a `step` finer than that over its range
  is widened.
- `CodeView` takes `lineNumbers`, and BuildDog does not draw line numbers yet.
- `Link`'s `href` is `https:`, `http:` or `mailto:`.
- `Image` is in the catalogue, but a surface panel does not draw one yet. It
  shows an empty frame in its place, and `definePanel`, `openSurface` and
  `check` warn of it. Leave it out.
- A `ListItem` with `onPress` is one press target: it cannot hold another
  control.
- `Tabs` holds only `Tab`, `List` only `ListItem`, and `Menu` only `MenuItem`
  and its one button; each item lives only there. So do a board's parts:
  `Board` holds only `Lane`, a `Lane` holds only `BoardCard` and `LaneFoot`,
  and each lives only there.

## Layout

`Stack` (a column) and `Row` are most of a layout. `Box` is the general one,
with padding, sizes, borders and scrolling. `Grid` lays its children in
columns, `Card` groups them under a title, `Toolbar` holds a row of controls
under a label, and `Separator` draws a line. `Tabs` and `Collapsible` show one
part at a time.

```ts
Tabs({
  label: 'Views',
  value: bind('/view/tab'),
  defaultValue: 'open',
  children: [
    Tab({ value: 'open', label: 'Open', children: Stack({ children: [Text({ text: 'What is still open.' })] }) }),
    Tab({ value: 'done', label: 'Done', children: Stack({ children: [Text({ text: 'What is finished.' })] }) }),
  ],
})
```

A value control whose value is bound keeps it in the viewer's own data, so
each viewer has its own tab, with nothing sent. `defaultValue` is what it
shows while the path holds nothing.

## Text and content

```ts
Stack({
  gap: 'sm',
  children: [
    Heading({ level: 2, text: bind('/title') }),
    Text({ tone: 'warning', text: bind('/warning'), visible: call('required', { value: bind('/warning') }) }),
    Row({ gap: 'xs', children: [Badge({ tone: 'success', text: 'Merged' }), RelativeTime({ at: bind('/mergedAt') })] }),
    KeyValue({ items: bind('/facts') }),
    Callout({ tone: 'accent', title: 'Note', children: [Markdown({ content: bind('/notes') })] }),
    CodeView({ code: bind('/log'), language: 'shell', maxHeight: 'md' }),
  ],
})
```

`Text`, `Heading`, `Badge`, `Code`, `Link`, `Markdown`, `CodeView`,
`KeyValue`, `Callout`, `RelativeTime`, `Icon`, `AgentIcon` and `EmptyState`
show what the data holds. `RelativeTime`'s `at` is milliseconds since 1970,
which every viewer shows in its own words. Text that comes
from an agent or a web page is shown as text, never run: Markdown draws no
HTML.

## Status

`Progress` with a `value` from 0 to 100, or none for one that runs without an
end; `StackedProgress` for a share of work that is `done`, `inReview`,
`inProgress` and `remaining`; `Spinner` and `Skeleton` while the worker reads
something. Each takes a `label` that names it for a screen reader.

```ts
StackedProgress({ label: 'Sprint', done: bind('/done'), inProgress: bind('/doing'), remaining: bind('/left') })
```

## Charts and figures

The phone does not draw `Chart`, `Stat`, `Sparkline` or `Steps` yet. In the
place of each it shows a sentence that says so and names the component. Where a
panel or a door has to make sense on the phone, say the same figures in a
`Text`, a `KeyValue` or a `Table` as well.

A `Chart` draws the records of `data` along its axis, by the field that `x`
names, and one series for each entry of `series`, whose `key` names the field
that holds its values. Bind `data` to a list that the worker keeps, and the
chart follows it:

```ts
Chart({
  label: 'Pull requests this week',
  kind: 'bar',
  stacked: true,
  data: bind('/week'),
  x: 'day',
  series: [
    { key: 'opened', label: 'Opened' },
    { key: 'merged', label: 'Merged' },
  ],
})
```

with a model such as `{ week: [{ day: 'Mon', opened: 4, merged: 2 }, { day:
'Tue', opened: 7, merged: 5 }] }`.

- `kind` is `line` (the default), `area` or `bar`. `stacked` piles an area's
  or a bar's series on each other, and the readout then adds their total.
- BuildDog draws the axis from zero, on round steps, and the legend when there
  are two series or more. Series N takes the design system's chart colour N,
  and each line ends in a marker of its own shape, so no series is told apart
  by colour alone. A single series has no legend: say what it is in a
  `Heading` or a `Text` above it.
- Each chart picks a scale that fits its own values. To compare charts that
  stand side by side, give them the same `scaleGroup` and the same `unit`: all
  of them are then drawn on the scale that fits the largest. That holds across
  the machines that a door joins too, where no worker sees another's values.
  Give them the same `height` as well, because it decides how a scale is
  rounded.
- A pointer over the chart, or the arrow keys once it has focus, shows every
  series at that record. A screen reader reads `label` and a table of the same
  records.
- A value is a number, or null where there is none, which breaks a line there.
  `x` is a field of every record, text or a number, and the records are drawn
  in their order. `unit` follows each value in the readout (`ms`, `%`).
- A chart draws at most 8 series: fold the smallest into one, or draw a second
  chart. A chart draws at most 5000 records, and a `Sparkline` at most 5000
  values. A chart is one component however many records it draws.
- Records that do not fit the series draw the chart as a placeholder, with a
  warning that says which record and what to change. `definePanel` refuses
  such records when the layout writes them as themselves.

`Stat` is one figure: what it measures (`label`), its `value` with a `unit`,
and how it changed. A number in `change` is drawn with its sign and an arrow,
and text is drawn as it is (`'+4.2%'`). `tone` colours the change, since only
you know whether up is good, and `caption` says against what (`'since last
week'`). `Sparkline` is a small trend with no axis, for beside a `Stat`, whose
name for a screen reader says its range. `Steps` draws the stages of a run,
each with its state's glyph and word, and marks the current one.

```ts
Row({
  gap: 'lg',
  children: [
    Stat({ label: 'Merged', value: bind('/merged'), change: bind('/mergedChange'), tone: 'success', caption: 'since last week' }),
    Sparkline({ label: 'Merged by day', values: bind('/mergedByDay'), area: true }),
    Steps({ label: 'Release', steps: bind('/release') }),
  ],
})
```

## Actions

`Button`, `IconButton`, `Link`, `ListItem` and `MenuItem` are pressed. A press
sends an action, or runs a call in the viewer:

```ts
Row({
  gap: 'sm',
  children: [
    Button({ text: 'Run checks', tone: 'accent', onPress: action('checks.run', { context: { id: bind('/view/selected') } }) }),
    IconButton({ icon: 'open-external', label: 'Open on the web', onPress: call('openUrl', { url: bind('/url') }) }),
    Link({ text: 'The agent', onPress: call('openChat', { id: bind('/agentId') }) }),
    Link({ text: 'The file', onPress: call('openFile', { path: bind('/path'), line: bind('/line') }) }),
    IconButton({ icon: 'close', label: 'Close', onPress: set('/view/drawer', false) }),
  ],
})
```

`openUrl`, `openChat`, `quoteInChat` and `openFile` run only from the person's
press on one of these controls. `openChat` brings a chat of the panel's
workspace to the front by its agent id, at an `item` in it when the press names
one. `quoteInChat` puts a text in that chat's message box as a quote, which the
person sends or not (the `conversations` topic describes both). `openFile` brings a file of the workspace by its path there, at
a line and a column counted from 1. A door has no workspace of its own, so in
a door they all take a `workspaceId` as well, naming the workspace that holds the
chat or the file. A panel may leave it out. A `Link` with an `href` and no `onPress`
opens its address. A press on a `BoardCard` opens nothing, since a press that
ends a drag is not one.

Before a web address opens, the window asks the person, for example "Reading
wants to open example.com", with Open, "Always allow example.com" and Cancel.
"Always allow" holds for your extension and that host until the window closes
or your extension is switched off. A `mailto:` address opens without a
question, and any other kind of address opens nothing.

## Inputs and checks

`Input`, `Textarea`, `Checkbox`, `Switch`, `Select`, `RadioGroup`, `Slider`
and `DateTimeInput` take what the person types or picks. Bind the value to a
path under `/view` and read it in the context of the action that uses it:

```ts
Stack({
  gap: 'sm',
  children: [
    Field({
      label: 'Title',
      required: true,
      children: [Input({ label: 'Title', labelHidden: true, value: bind('/view/draft/title') })],
    }),
    Select({
      label: 'Priority',
      value: bind('/view/draft/priority'),
      defaultValue: 'normal',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'normal', label: 'Normal' },
        { value: 'high', label: 'High' },
      ],
    }),
    Input({
      label: 'Email',
      value: bind('/view/draft/email'),
      checks: [{ condition: call('email', { value: bind('/view/draft/email') }), message: 'That is not an address.' }],
    }),
    Button({
      text: 'Save',
      checks: [{ condition: call('required', { value: bind('/view/draft/title') }), message: 'Give it a title.' }],
      onPress: action('item.save', { context: { draft: bind('/view/draft') } }),
    }),
  ],
})
```

- Nothing is sent while the person types. `Input`'s `onSubmit` runs on Enter,
  and `Textarea`'s on Cmd+Enter (Ctrl+Enter off macOS).
- The worker empties a form after it handled it with
  `view.remove('/view/draft')`. A control whose path holds nothing shows its
  default, or else nothing.
- The checks are `required`, `regex`, `length` (`min`, `max`), `numeric`
  (`min`, `max`) and `email`, combined with `and`, `or` and `not`, and
  `equals` and `includes` compare. A `regex` pattern is written out and is at
  most 256 characters: literals, escapes, character classes such as `[A-Z]`,
  anchors, and quantifiers on one of these, with at most two long
  quantifiers. It has no groups and no `|`: write `[A-Z]{2}-\d{4}`, not
  `(AB|CD)-\d{4}`. It is tested against at most 2,000 characters.
- A check is for the person's sake. The handler checks again, since the
  worker trusts nothing that a client sends.
- A control bound to the shared model writes the viewer's copy at once, and
  keeps it until the worker writes that path (the `panels` topic says what
  that means for a refusal).

## Lists, tables and trees

A `List` draws its `ListItem`s from the data with `each`:

```ts
List({
  label: 'Runs',
  children: each(
    '/runs',
    'id',
    ListItem({
      title: bind('name'),
      description: bind('status'),
      icon: 'play',
      current: call('equals', { a: bind('id'), b: bind('/view/selected') }),
      onPress: action('run.open', { context: { id: bind('id') } }),
    }),
  ),
})
```

A `Table` takes its `columns` and `rows` as data, so bind them to lists that
the worker keeps. A sort is the worker's: a click on a sortable column sends
`onSortChange` with `{ column, direction }` as `$event`, and the worker writes
the rows in that order and the sort where `sort` reads it. A selection bound to
`/view` is the viewer's own:

```ts
Table({
  label: 'Pull requests',
  columns: [
    { key: 'title', label: 'Title', sortable: true },
    { key: 'updated', label: 'Updated', align: 'end', sortable: true },
  ],
  rows: bind('/rows'),
  sort: bind('/sort'),
  selectionMode: 'multiple',
  selected: bind('/view/chosen'),
  onSortChange: action('rows.sort'),
  onRowAction: action('row.open'),
  emptyText: 'Nothing open',
  maxHeight: 'lg',
})
```

A sort kept in the shared model orders the table for every viewer. To let each
viewer sort its own way, write the rows in its order under its `/view`, within
the view's 32 KiB.

A `Tree` takes `items` as data, each `{ key, label, children? }`. It keeps
which items are open itself, from `defaultExpanded`, and reports a selection
(`onSelect`), an item opened or closed (`onToggle`) and an item activated
(`onAction`).

## Timelines

A `Timeline` shows what was done, in order, with the work that branched off and
came back: a build pipeline, the history of a review, a deployment.

```ts
Timeline({
  label: 'Release 2.1',
  selected: bind('/view/step'),
  onSelect: action('step.open'),
  items: [
    { key: 'ask', kind: 'note', title: 'Ship 2.1 once the upload test passes twice.' },
    { key: 'build', title: 'Build the installers', description: 'Ran 3 commands', icon: 'terminal', state: 'done' },
    { key: 'windows', kind: 'branch', title: 'Windows checks', state: 'done' },
    { key: 'upload', branch: 'windows', title: 'Run the upload test', state: 'failed' },
    { key: 'fix', title: 'Write smaller parts', state: 'running', added: 18, removed: 5, startedAt: 1796810000000 },
  ],
})
```

Its items are data, in the order that they happened, so a panel binds them to
its model: `items: bind('/release')`.

- A `step` is a piece of work. A `note` is something from outside that joined
  the work, such as a request, and is drawn flat. A `branch` is the header of
  a side line, and every item whose `branch` is its key belongs to it. A
  branch may belong to another branch.
- `description` is one quiet line under the title that says what was done.
  `added` and `removed` are lines, drawn as a diff count. An item with none of
  them takes no second line.
- `startedAt` and `endedAt` give how long an item took. An item that is
  `running` and has only a start counts up by itself, so send nothing while it
  runs. In the graph the times also decide which items stand side by side.
- An `abandoned` item is a dead end: it is struck through and stands beside
  its line, which goes on past it.
- `layout` is `auto` unless you set it. The `list` is one column with each
  branch indented under its header. The `graph` draws the branches in columns
  beside the main line. `auto` draws the graph when something branches and
  every column has room, and the list otherwise. A phone always draws the list.
- Add new items at the end. A viewer who is at the end stays at the end, and
  one who has scrolled up stays where they are. When `selected` changes, the
  item comes into view, and clearing it moves nothing.
- With `follow` the timeline opens at its newest item, for work that is still
  going on. It stays at the end as items arrive, until the viewer scrolls away.
  Without it a timeline opens at its first item.
- Which branches are folded is each viewer's own, and is not reported.

An item whose `branch` names no branch is drawn on the main line, and so is a
branch that belongs to itself through others. Two items with one key, or too
many items, draw a placeholder in place of the timeline.

## Boards

```ts
Board({
  label: 'Tasks',
  onMove: action('task.move'),
  children: each(
    '/lanes',
    'key',
    Lane({
      laneId: bind('key'),
      title: bind('title'),
      icon: bind('icon'),
      emptyText: 'Nothing here',
      children: each(
        'cards',
        'key',
        BoardCard({
          cardId: bind('key'),
          title: bind('title'),
          description: bind('summary'),
          draggable: true,
          onPress: action('task.open', { context: { key: bind('key') } }),
          children: [AgentIcon({ cli: bind('cli'), model: bind('model') }), Text({ text: bind('model') })],
        }),
      ),
    }),
  ),
})
```

A `Board` draws its lanes side by side, and its row scrolls when they do not
fit. A lane's count is the number of cards that it holds unless `count` says
otherwise, `emptyText` is what an empty lane says, and its `icon` sits before
its title (the lifecycle glyphs suit a lane that is a stage of work). A
`LaneFoot` is drawn under a lane's cards, outside their scroll, for one
control such as a field that adds a card.

From catalogue 9, `layout: 'list'` draws the same lanes one under the other, as
the groups of one list: a card is a row with its lane's icon before its title
and its footer at the end of the line. Each group folds, and starts folded when
its lane has `defaultOpen` false, which suits the work that is done. An empty
group is its heading alone. Cards keep their ids, menus and moves, so bind
`layout` to a path under `/view` to let each viewer switch between the two
without drawing the cards twice. On a phone a row moves by its menu, and is
not dragged.

A card is one press target. Its `title` clamps to two lines and its
`description` to two more. Its text and children are its footer, a single line
that never wraps: the first `Text` takes the room that the marks leave and
truncates, and a footer holds text, `Text`, `Code`, `Badge`, `RelativeTime`,
`Icon` and `AgentIcon`, and never a control. An `Icon` or an `AgentIcon` in a
card is described to a screen reader as part of the card. `AgentIcon`'s `cli`
is a runtime's id, such as `claude-code`, `codex` or `opencode`.

A card with `draggable` moves: by a drag, by Option and an arrow key (Alt off
macOS), or by "Move to" in its context menu, which lists each lane that
accepts it. A lane with `acceptsDrop` false refuses cards. Lane ids must be
unique on the board, and card ids across all of its lanes. How the worker
answers a move, with `beforeCardId`, is in the `panels` topic.

## Menus

A `Menu` opens from the one `Button` or `IconButton` that it holds and lists
its `MenuItem`s. A `Menu` with no button is a context menu: it must be a direct
child of a `BoardCard` or a `ListItem`, which opens it with a right-click, or
with Shift+F10 or the context menu key.

```ts
Menu({
  label: 'Actions for this task',
  children: [
    IconButton({ icon: 'more', label: 'More' }),
    MenuItem({ label: 'Rename', icon: 'edit', onSelect: action('task.rename', { context: { key: bind('/view/selected') } }) }),
    MenuItem({ label: 'Delete', icon: 'delete', tone: 'danger', onSelect: action('task.askDelete', { context: { key: bind('/view/selected') } }) }),
  ],
})
```

Inside a list's item, as a card's context menu is, an item's context binds
paths relative to the item, such as `{ key: bind('key') }`. The button opens
the menu, so it takes no `onPress`. An item with no
`onSelect` is disabled. Choosing an item closes the menu and gives focus back
to the button. A Menu keeps whether it is open in the window unless it binds
`open` to a path under `/view`; one that binds it is never drawn for each item
of a list.

## Dialogs and drawers

A `Dialog` is drawn over the panel and bounded by it. A `Drawer` slides in from
the panel's right, for something to read or work on beside what the person was
doing. From catalogue 9, `placement: 'beside'` puts it in a column beside the
panel's content instead, with no scrim, so that the person can go on using the
content while it is open. A panel that is too narrow for both, and a phone,
draw it over the panel as before. Each binds `open` to a path under `/view`, which the component writes
itself as the person closes it (Escape, the close button, the scrim, a
Dialog's cancel button), so closing sends nothing unless you give `onClose` an
action.

```ts
Stack({
  children: [
    Button({ text: 'Delete…', tone: 'danger', onPress: set('/view/confirm', true) }),
    Dialog({
      title: 'Delete this task?',
      open: bind('/view/confirm'),
      confirmLabel: 'Delete',
      confirmTone: 'danger',
      cancelLabel: 'Keep it',
      onConfirm: action('task.delete', { context: { key: bind('/view/selected') } }),
      children: [Text({ text: 'Its branch is deleted too.' })],
    }),
  ],
})
```

Confirming does not close a dialog: the worker writes its path false when the
work is done (`view.write('/view/confirm', false)`), and may keep it open while
the work runs. A dialog always has its close button and Escape, so the person
can always leave it. Keep one overlay outside a list, and the chosen item
under `/view` (the `panels` topic shows how). A closed overlay is still
checked, so give it a literal `title` or start the view with one.

## Passwords and keys

`SecretField` takes a password or an API key and saves it into your
extension's own secrets, under `name`, for the https origins in `sites`. Your
code is never given the value. It is told that one was saved by the action in
`onSaved`, which carries nothing from the field, and it uses the secret with
`fetchWithSecret` (the `brokers` topic):

```ts
SecretField({
  label: 'Weather API key',
  name: 'weather-api',
  sites: ['https://api.weather.example'],
  saved: bind('/hasKey'),
  onSaved: action('key.saved'),
})
```

- BuildDog draws the box, its Save button and the line under it, which says
  which sites the value is sent to. You cannot change that line, and the value
  is saved for exactly those sites.
- While `saved` is true, the empty box says that a value is kept. Read it with
  `has(name)` when the model loads, and set it in the `onSaved` handler. What
  the person types next replaces the value that is kept.
- The extension needs `secrets:own`, and the person who saves needs
  `extension:operate`, as for `set`.
- In a door that is merged from several machines, a field outside every joined
  item saves on each of those machines, as a press there reaches each of them.
- An `Input` of type `password` still works, and it only hides what is typed:
  the value is an edit like any other, so your code and the panel's data hold
  it. Use `SecretField` for anything that you would not print.

## Moments

`DateTimeInput` takes a moment with the day and time fields of BuildDog's own
schedule editor. Its value is an instant, milliseconds since 1970 UTC, or
nothing:

```ts
DateTimeInput({ label: 'Start at', value: bind('/view/startAt'), min: bind('/today') })
```

An instant means one moment wherever it is read, and each viewer sees it in
its own machine's zone. The fields reach whole minutes, so a moment that the
person makes is on a whole minute, and a moment outside `min` and `max` is
brought to the nearer end. The clear button beside the fields is the only way
to clear the moment. Give `min` and `max` values that stay put, from the
model, rather than a time that moves.

## Choosing an agent

`AgentPicker` is BuildDog's own agent and model picker, the one that the
composer opens. Its choice is `{ cli, model?, effort? }`, the ids that the
conversation service's `create` takes, so a worker can hand it straight over:

```ts
Stack({
  children: [
    AgentPicker({
      label: 'Agent for new tasks',
      cli: bind('/view/agent/cli'),
      model: bind('/view/agent/model'),
      effort: bind('/view/agent/effort'),
    }),
    Button({ text: 'Start', onPress: action('task.start', { context: { agent: bind('/view/agent') } }) }),
  ],
})
```

BuildDog lists the chat runtimes that the panel's machine can start a chat on.
The panel never sees the list and needs no permission to show the picker: it
hears only the choice. A choice of another runtime carries no effort from the
old one. While the panel gives no `cli`, the picker asks the person to choose
an agent and chooses none for them, so the panel holds no agent until the
person picks one.

## The catalogue's functions

| Function | Arguments | What it gives |
| --- | --- | --- |
| `set`, `toggle`, `clear` | `path`, and `value` for `set` | Writes the viewer's own data; only as a press |
| `openUrl`, `openChat`, `openFile` | `url`; `id`, `workspaceId?`, `item?`; `path`, `line?`, `column?`, `workspaceId?` | Opens something; only from a press |
| `quoteInChat` | `id`, `workspaceId?`, `text` (at most 8,000 characters) | Puts a quote in a chat's message box; only from a press |
| `required` | `value` | A check that fails only for null, undefined, empty text and an empty list, so a text of only spaces passes: trim it in the handler |
| `regex` | `value`, `pattern` | A check: the whole value matches |
| `length`, `numeric` | `value`, `min?`, `max?` | A check |
| `email` | `value` | A check |
| `and`, `or` | `values`, at most 64 | A boolean |
| `not` | `value` | A boolean |
| `equals` | `a`, `b` | Whether two values are the same; objects and lists compare by what they hold |
| `includes` | `list`, `value` | Whether the list holds an item that equals the value |
| `formatString` | `value` | Text with each `${path}` replaced by a text, a number or a boolean; a path is read as `bind` reads it, so one with no leading `/` is relative to a list's item |
| `formatNumber` | `value`, `decimals?`, `grouping?` | A number in the viewer's language |
| `formatCurrency` | `value`, `currency`, `decimals?`, `grouping?` | An amount in the viewer's language |
| `formatDate` | `value`, `format` | A date by a pattern of `y`, `M`, `d`, `E`, `H`, `h`, `m`, `s` and `a`, at most 64 characters |
| `pluralize` | `value`, `other`, and `zero`, `one`, `two`, `few`, `many` | The text for the number, by the viewer's language |

## What a control reports

What a control reports arrives in its action's context as `$event`:

| Control and prop | `$event` |
| --- | --- |
| `Input`, `Textarea` `onChange`, `onSubmit` | The text |
| `Checkbox`, `Switch` `onChange`; `Collapsible` `onChange` | `true` or `false` |
| `Select`, `RadioGroup`, `Tabs` `onChange` | The chosen value |
| `Slider` `onChange` | The number |
| `SecretField` `onSaved` | Nothing: the value was saved |
| `DateTimeInput` `onChange` | The instant, or null |
| `AgentPicker` `onChange` | `{ cli, model?, effort? }` |
| `Board` `onMove` | `{ cardId, fromLaneId, toLaneId, index, beforeCardId }` |
| `Table` `onSortChange`, `onSelectionChange`, `onRowAction` | `{ column, direction }`, `{ keys }`, `{ key }` |
| `Tree` `onSelect`, `onToggle`, `onAction` | `{ key }`, `{ key, expanded }`, `{ key }` |
| `Timeline` `onSelect` | `{ key }` |
| `Menu` `onOpenChange` | `true` or `false` |

A press (`onPress`, `onSelect`, `onConfirm`) reports nothing: put what the
handler needs in the action's context.

## Limits

What a viewer draws is checked whole. A view over these limits is refused, the
last good one stays on screen, and the viewer says why (a test's `errors`):

| Limit | |
| --- | --- |
| Nodes (components and texts) | 5000 |
| Depth | 64 |
| Size (text lengths plus a fixed cost per node and prop) | 512 KiB |
| A text | 16 KiB |
| A label, title, description or placeholder | 1024 characters |
| Props on one component | 32 |
| `Select` options | 500: more refuses the whole view |

A component's own data over its cap draws that component alone as a
placeholder, with a warning, and the rest of the panel draws:

| Data | Cap |
| --- | --- |
| A `Table`'s columns, rows | 32, 5000 |
| A `Tree`'s items (every level), depth | 2000, 16 |
| `RadioGroup` options | 50 |
| `KeyValue` items | 200 |
| `Markdown` and `CodeView` text | 64 KiB |
| A `Chart`'s series, records | 8, 5000 |
| A `Sparkline`'s values | 5000 |
| `Steps` steps | 100 |
| A `Timeline`'s items | 2000 |

The limits of the model, the view and the messages are in the `panels` topic.
