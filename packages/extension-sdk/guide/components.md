# Components panels: BuildDog's own controls

A components panel describes its UI as data. Its module runs hidden and
sandboxed and renders a tree of BuildDog's components; BuildDog checks the tree
and draws it with its own controls, so the panel matches the app in light and
dark, follows its keyboard and focus rules, and needs no HTML and no CSS. Use
one for lists, forms, tables, trees and status: most panels an extension
needs. Draw your own page (a panel without `ui`, the `styling` topic) only for
what the catalogue cannot draw: a canvas, a chart, a custom widget.

Start from the template: `extension.create` with `template: "components"`, or
`npx -p @builddog/extension-sdk builddog-extension init my-panel --template components`. It makes a
checklist panel with its tests and check scenarios. The SDK's
`examples/components-sample/` folder has three more: a counter, a form, and a
table with a tree.

## The manifest

A panel with `"ui": "components"`. Its `entry` is the module: `.tsx`, `.ts`,
`.jsx` or `.mts` as written, or a bundled `.js` or `.mjs`.

```json
{
  "tier": "ui",
  "contributes": {
    "panels": [
      { "id": "checklist", "title": "Checklist", "icon": "check", "entry": "src/panel.tsx", "ui": "components" }
    ]
  }
}
```

It asks for no permission of its own. Persisted atoms need none either; what
it calls BuildDog for needs what that call needs (`storage:own` for storage,
`settings:own` for Settings values, `secrets:own` for secrets).

## Writing a panel

The entry's default export is a component: a function returning JSX of the
catalogue's components, which it imports by name from
`@builddog/extension-sdk/components`. BuildDog provides that module when it
loads the panel; the panel never bundles it.

```tsx
import { atom, read, update, Button, Stack, Text } from '@builddog/extension-sdk/components'

const count = atom('count', 0, { persist: 'plugin' })

export default function Counter() {
  return (
    <Stack gap="sm">
      <Text>Pressed {read(count)} times</Text>
      <Button onPress={() => update(count, (n) => n + 1)}>Press</Button>
    </Stack>
  )
}
```

- BuildDog compiles the `.tsx` with the automatic JSX runtime, its import source
  `@builddog/extension-sdk/components`. For TypeScript to check it the
  same way, the project's tsconfig.json has `"jsx": "react-jsx"` and
  `"jsxImportSource": "@builddog/extension-sdk/components"` (the template
  has them).
- There are no lowercase tags: a components panel never draws HTML. Your own
  function components are fine; they are called while rendering, and only
  the catalogue's components reach BuildDog.
- `mount(Component)` from the same module draws a component too, for an entry
  that does not default-export one. It is drawn where a default export is:
  after the stored atoms load and `setup` runs.
- The entry imports its own files by relative paths, as every surface does,
  and nothing else by a package name but the components module.
- A `key` on an element keeps its identity across renders (`list.map((item)
  => <ListItem key={item.id} …/>)`); two siblings with the same key refuse the
  render.
- An event handler is a prop (`onPress`, `onChange`, …). BuildDog runs the one
  bound in the tree the person saw, never one a newer render moved.

## State: atoms

There are no hooks. State lives in atoms; reading one while rendering draws
the panel again whenever it changes, at most about once a frame.

| Call | What it does |
| --- | --- |
| `atom(initial)` | An atom for this panel run |
| `atom(key, initial, { persist, version, migrate })` | A named atom: `key` is 1–128 letters, digits or `. _ : -`, unique in the extension |
| `derived(() => …)` | A read-only atom computed from others |
| `read(atom)` | Its value; while rendering, the render follows it |
| `set(atom, value)` | Store a value, from an event handler |
| `update(atom, (previous) => next)` | Replace the value with what the function returns |

`set` and `update` while rendering throw: a write there would render again for
ever. Call them from handlers, `setup`, or a promise's callback.

A named atom's `persist` says where its value lives:

| `persist` | Kept | Read by |
| --- | --- | --- |
| `memory` (the default) | This run. A development folder's reload hands keyed memory atoms to the next run, so half-typed text survives a save | The panel |
| `plugin` | Every run, the same in every workspace, stored by BuildDog for the extension | The panel |
| `workspace` | Every run, per workspace | The panel |
| `storage` | The extension's storage under the atom's key (needs `storage:own`) | The panel, and the worker with `getModuleStorage` |

BuildDog reads the `plugin` and `workspace` atoms before the first render, and
stores a change about 400 ms after it, or at once when the panel is hidden or
closes. Values are plain JSON: a value that is not is refused with an error
and kept for this run only. A value is at most 512 KiB (about its size as
JSON), and each scope's atoms together at most 1 MiB; past either, the error
says so and the value is kept for this run only. A write BuildDog turned away
for coming too often is sent again shortly, with the atom's value then. A
`workspace` atom in a panel opened outside a workspace is kept for the run
alone.

**Versions.** When a stored shape changes, raise `version` (a whole number
from 1) and give `migrate(stored, fromVersion)`, which turns what an older
version stored into the new shape. Without `migrate`, a value of an older
version is not read and the atom starts from `initial`. A `migrate` that
throws is reported as the panel's error, and that atom alone starts from
`initial`. A value a newer version stored (another build of the extension) is
never migrated: the atom starts from `initial`, and the stored value stays
until the atom changes. A development folder's reload never migrates: a
memory atom whose version changed starts over.

```ts
const name = atom('name', { first: '', last: '' }, {
  persist: 'workspace',
  version: 2,
  migrate: (old, from) => (from === 1 ? { first: String(old), last: '' } : { first: '', last: '' }),
})
```

**`storage` atoms are read once.** The value is read from storage before the
first render (or when the atom is made, after it), and each change is written
back. It does not change while the panel runs when the worker writes that key:
have the worker `emit` an event and `set` the atom from `worker.on`, or read
the key again with `storage.get`.

## Lifetime and setup

A run starts when the panel opens and ends when it closes (or, in a
development folder, when a save reloads it). In order: the module loads,
BuildDog hands over the persisted atoms, `setup` runs, then the first render.

An optional named export `setup(ctx)` runs once per run, before the first
render, and may return a cleanup function, which runs when the run ends.

The module's top level runs before BuildDog starts the panel: `on()`,
`worker.on()` and `host.call()` there throw an error that says so. Call them
from `setup` or a handler.

| `ctx.` | What it is |
| --- | --- |
| `subscriptions` | Push a `Disposable` (`on(…)`, `worker.on(…)`) and it is disposed when the run ends |
| `signal` | An `AbortSignal` that aborts when the run ends: hand it to long calls |
| `visible` | A read-only atom: true while the person can see the panel. Read it while rendering, or pause polling while it is false |
| `panel` | `{ id, workspaceId? }`: which panel, in which workspace |
| `args` | A read-only atom: the JSON that the panel was last opened with by the worker's `studio.openPanel` or an agent's `extension.open`, or undefined when the person opened it. Read it while rendering and the panel draws again when it is opened with another. `on('open', handler)` hears each opening as `{ args }`, the same argument again included |

```ts
import { atom, set, worker, type PanelContext } from '@builddog/extension-sdk/components'

const progress = atom(0)
const status = atom<unknown>(null)

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(worker.on('progress', (payload) => set(progress, payload as number)))
  void worker.read('status').then((answer) => set(status, answer))
}
```

## Talking to BuildDog

The same module exports what a panel reaches BuildDog with. Each call goes
through the window to BuildDog's gate, as a frame's calls do, and is checked
against the permissions in extension.json and against whoever opened the
panel.

| Export | What it reaches |
| --- | --- |
| `host.call(method, params, { signal?, timeoutMs? })`, `host.has(method)` | Any frame host method (the `api-renderer` topic): `workspace.list`, `files.read`, `chat.draft`, `toast`, … typed as a frame's `studio.host.call` is. A refusal rejects with its `code` |
| `api.version` | The version of this module's shape (now 1), as a frame's `studio.api.version` |
| `env.locale`, `env.theme`, `env.client` | BuildDog's language; `{ colorScheme }` (reading it while rendering draws again when the person switches light and dark); `'desktop'` (a local or paired desktop window) or `'web'` |
| `ui.catalog`, `ui.has(component, prop?)` | The catalogue version this BuildDog draws (now 7), and whether it draws a component or takes a prop on it |
| `storage.get(key)`, `.set(key, value)`, `.delete(key)`, `.keys({ prefix })` | The extension's storage, each taking `{ workspaceId }` for a workspace's (`storage:own`) |
| `settings.get(key?)`, `settings.set(key, value)`, `settings.onDidChange(handler)` | Its Settings values (`settings:own`). `onDidChange` hears them change, in BuildDog's Settings or by any other writer, and is handed the values as they are now; whoever opened the panel must be able to read them |
| `secrets.has(key)`, `secrets.set(key, value, { allowedOrigins })`, `secrets.delete(key)` | Its secrets (`secrets:own`). The value goes in and never comes back to a panel: only whether one is set does. The worker sends it, with `fetchWithSecret`, to the origins given |
| `worker.read(method, params)`, `worker.operate(method, params)` | Its worker's declared methods (`registerMethods`), as `read` or `operate` |
| `worker.on(topic, handler)` | The worker's events (`studio.emit(topic, payload)`); `'*'` hears every topic as `{ topic, payload }` |
| `on(event, handler)` | BuildDog's events (`workspace.changed`, …, the `events` topic), with each event's read permission, and `'theme'` |
| `shell.openExternal(url)` | Open an `https:`, `http:` or `mailto:` URL in the system browser of the machine the window is on, after a press (below) |

**The gesture rule.** Opening a URL, or bringing a chat or a file to the front
with `host.call('tabs.focus', …)`, needs the person: a press on one of
BuildDog's own controls (a `Button`, `IconButton`, `ListItem`, `Link` or
`MenuItem`) grants the panel one `shell.openExternal` or `tabs.focus`, and
only when that control has stood still
for 500 ms: the same place in the tree, the same type, label and target, and
the same position on screen. Anything that moves it, a sibling growing above
it included, starts the wait again, so a panel cannot slide a control under
the pointer just before a click. Scrolling the panel is not a move. A call
without a press is refused with `not_permitted`. Make the call in the press's
own handler, as its first step: the press is good for one call within a
second. BuildDog asks the person before a web address opens. A `Link` with an `href`, and a
link in `Markdown`, open the same way without a handler. There is no file save
dialog: write a workspace's file with `files.write` (`workspace-files:write`),
or hand the data to the worker.

## Hot reload

In a development folder (`npm run dev`), a save starts a new run of the panel
and BuildDog keeps the old tree on screen until the new one draws:

- keyed memory atoms are handed to the new run, so what was typed, the tab
  shown and the row picked stay (plain JSON only; another value, or a changed
  `version`, starts that atom over); `plugin` and `workspace` atoms are read
  from where they are stored, as always;
- the new run's first tree replaces the old one with a brief "Reloaded" mark;
- a save that does not load (a syntax error, a throw before the first render)
  leaves the last good tree on screen, inert, under the error at its
  `file:line:column`. The next good save takes over.

An unkeyed `atom(initial)` starts over on every reload: key what should
survive one.

## No build step, or a bundle

BuildDog loads the `.tsx` as written, compiling its types and JSX away with every
line kept, so an error's line is your line. To bundle instead (a library of
your own, many files into one), bundle to a `.js` or `.mjs` entry with the
components module left out of the bundle, so the panel uses the one BuildDog
provides:

```sh
esbuild src/panel.tsx --bundle --format=esm --outfile=extension/dist/panel.js \
  --jsx=automatic --jsx-import-source=@builddog/extension-sdk/components \
  --external:@builddog/extension-sdk/components*
```

A bundle that includes its own copy of the module draws nothing: its atoms and
components belong to a runtime BuildDog never started.

## Testing

`mountPanel` from `@builddog/extension-sdk/testing` boots the panel as
BuildDog does, in Node with no window: the panel's own module on the real
components runtime, against the SDK's fake BuildDog (which refuses what BuildDog
refuses), each render checked as BuildDog checks it. `npm test`
(`builddog-extension test`) runs `test/*.test.ts` and `.tsx` with `node
--test`, or the project's own Vitest, the panel's JSX compiled as BuildDog
compiles it and the components module and the testing kit the SDK's own
copies, so the panel and the test share one runtime. Import `test` and
`assert` from the runner (`node:test`, `node:assert/strict`, or Vitest): the
testing module does not re-export them.

```tsx
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountPanel, stored } from '@builddog/extension-sdk/testing'
import * as panel from '../extension/src/panel'
import { manifest } from './manifest'

test('an item typed and added is kept for the workspace', async () => {
  const view = await mountPanel(panel, { manifest, panelId: 'checklist' })
  await view.type({ label: 'New item' }, 'Water the plants', { submit: true })
  assert.ok(view.find({ role: 'checkbox', label: 'Water the plants' }))
  assert.equal(view.valueOf({ label: 'New item' }), '')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
```

`mountPanel(module | Component, options)` takes the fake BuildDog's options
(`manifest`, `settings`, `secrets`, `results` by host method, `workspaces`,
`files`, `backlogItems`, `invoker`, `main` for a worker from
`createFakeMainHost`), or `studio` (one made beforehand), and `panelId`
(default `panel`), `workspaceId` (null for none), `theme`, `locale`, `client`,
`visible`, `persisted` (`{ plugin, workspace }`: values an earlier run
stored; `stored(value, version)` stores one as an older version did, to test
`migrate`), and `chatRuntimes` (what an `AgentPicker` lists, by default Claude
Code and Codex, both installed), and `args` (what the panel was opened with,
which `ctx.args` holds on the first run). It resolves once the panel has drawn. One panel runs at a time.

| On the view | What it does |
| --- | --- |
| `find(query)`, `findAll(query)` | Elements as drawn, by `{ type, role, text, label, testId }`: `text` and `label` exact or a RegExp, `label` a control's label or a card's, list item's or collapsible's title, `testId` the element's `key` |
| `press`, `type(target, text, { replace?, submit? })`, `submit`, `toggle`, `select(target, value)`, `slide(target, value)` | Act as the person: a press on a Button, IconButton, Link, ListItem or BoardCard; typing one edit per character; a Switch, Checkbox or Collapsible; a Select, RadioGroup or Tabs |
| `sort(table, column)`, `selectRows(table, keys)`, `activateRow(table, key)`, `loadMore(table)` | A Table |
| `move(card, { toLaneId?, index })` | A BoardCard, moved as a drag or the keyboard moves it (see Boards) |
| `dismiss(overlay)`, `confirm(dialog)` | An open Dialog or Drawer closed as the person closes it (Escape, its close or cancel button, the scrim), or a Dialog's confirm button pressed (see Dialogs and Drawers) |
| `setDateTime(input, at)` | A DateTimeInput set to a moment on a whole minute, or null, as its day and time fields set it (see Moments) |
| `choose(menu, item)` | A Menu's item, by its label: the target is the Menu, its button, or the BoardCard or ListItem whose context menu it is (see Menus) |
| `pick(picker, { cli, model?, effort? })` | An AgentPicker, chosen as the person chooses in BuildDog's picker (see Choosing an agent) |
| `expand(tree, key)`, `collapse`, `selectItem`, `activateItem` | A Tree |
| `valueOf(target)`, `rowsOf(table)`, `expandedOf(tree)`, `tree()` | What BuildDog shows: a control's value by the edit protocol, a Table's rows in the order drawn, a Tree's open items, the whole tree with handlers as `'[handler]'` |
| `errors`, `warnings`, `refusals` | What the panel threw and the renders BuildDog would refuse; the props and components it would drop; every call it refused, even one the panel caught |
| `persisted` | `{ plugin, workspace, storage }` as stored |
| `emit(event, payload)`, `post(topic, payload)`, `setVisible(visible)` | BuildDog's event or the theme; the worker's event; whether the person can see it |
| `open(args)` | Open the panel again with a new argument, as `studio.openPanel` does while it is open: `ctx.args` changes and `on('open')` hears `{ args }` |
| `rerender()`, `settled()`, `unmount()` | Render again; wait for renders, calls and stored writes; end the run (`setup`'s cleanup runs) |
| `studio` | The fake BuildDog behind it: its `calls`, `toasts`, `undeclared`, … |

A `results` entry may be a function of the params that throws
`hostError(code)` (from the same module), to see the panel handle a refusal.
Every press grants a gesture but a press on a BoardCard: the 500 ms stationary
rule is BuildDog's window's, and the test kit does not apply it.

## Check scenarios

`builddog-extension check` (and `npm run check`, and `npm run dev`'s
`--check` after every save) renders each components panel against the fake
BuildDog: once against an empty BuildDog, or once per scenario when the entry has
a `<entry-stem>.check.ts` beside it (`src/panel.check.ts` for
`src/panel.tsx`). Its default export is `defineCheck({ … })`, scenarios by
name:

```ts
import { defineCheck, hostError } from '@builddog/extension-sdk/testing'

export default defineCheck({
  empty: {},
  'with items': { persisted: { workspace: { items: [{ id: 'milk', text: 'Buy milk', done: false }] } } },
  'worker down': { results: { 'worker.read': () => { throw hostError('unavailable') } } },
})
```

A scenario takes `persisted`, `storage` (the extension's storage, by key),
`settings`, `secrets`, `results`, `theme`, `visible`, `workspaceId`,
`workspaces`, `files`, `backlogItems`, `invoker`, and `events` (`[{ event,
payload }]`, delivered in order after the first draw). With a worker, it is
activated first, so `worker.read` reaches its methods.

For each scenario `check` prints a few lines of what was drawn (headings,
notices, empty states, tables and trees with their row counts, the tab
selected, loading, placeholders), then its errors, which fail the check (a
throw, at its `file:line:column`; a render BuildDog would refuse), and its
warnings, which do not (props and components BuildDog would drop, and calls it
would refuse). `--json` answers them in `panels` (`{ ok, panels: [{ id,
entry, scenarios?, results: [{ name, summary, errors, warnings, refusals, tree
}] }], logs }`), the tree included.

## Shots

`builddog-extension shot` (and `npm run dev`'s `--shot`) draws a
components panel's tree with BuildDog's own renderer, as the window draws it, in
the theme asked for: open the PNG to see the panel. Its host calls are
answered by BuildDog. `shot <dir> --scenario <name>` pictures the panel in one
of its `.check.ts` scenarios instead: rendered on this machine as `check`
renders it, then drawn by BuildDog from that tree, so the scenario never
reaches the live panel or its worker.

## Inputs: BuildDog owns what is typed

A value control (`Input`, `Textarea`, `Switch`, `Checkbox`, `Select`,
`RadioGroup`, `Slider`, `Tabs`, `Collapsible`, `DateTimeInput`, a Table's
selection, a Tree's selected item) is either:

- **controlled**: `value` (or `checked`, `open`, `selected`) and its change
  handler. The panel holds the value in an atom and sets it in the handler.
  BuildDog owns what the person types while they type: each edit goes to the
  panel numbered, and a render that has not caught up with the person's
  typing is an echo and leaves the text alone, so no keystroke is lost to a
  slow render. A render that has seen every edit is the panel's word: setting
  the atom to `''` after a submit clears the box. A `value` with no handler is
  read-only.
- **uncontrolled**: `defaultValue` (`defaultChecked`, …), with or without a
  handler. BuildDog keeps the value; the panel hears it change. BuildDog keeps it
  across a development reload too, as a keyed atom's draft is kept: what was
  typed stays while the control stays on screen.

`Input`'s `onSubmit` is Enter; `Textarea`'s is Cmd+Enter (Ctrl+Enter off
macOS). A Table's sort is the panel's: BuildDog draws the column a click asked
for and reports it with `onSortChange`, and the panel hands the rows over in
that order.

## The catalogue

Props are semantic only: tones, sizes and gaps, never classes, styles or
colours. `ui.has` says what this BuildDog draws; the catalogue version a
component arrived in is in the table. A prop BuildDog does not know, or a value
it refuses, is dropped with a warning; a component it does not know, or one
missing a required prop, is drawn as a neutral placeholder. The types in
`@builddog/extension-sdk/components` are the authority on each prop.

Every component also takes `visible` (catalogue 7). A component with
`visible={false}` is checked like any other, and then neither it nor anything
it holds is drawn. It is the way to show and hide a part of a panel by a value,
and in the data form below it is the only way.

The shared vocabulary: `Gap` is `'none' | 'xs' | 'sm' | 'md' | 'lg'`, `Align`
`'start' | 'center' | 'end' | 'stretch'`, `Justify` `'start' | 'center' |
'end' | 'between'`, `Size` `'xs' | 'sm' | 'md'`, `Variant` `'solid' |
'outline' | 'ghost'`, `MaxHeight` `'sm' | 'md' | 'lg' | 'none'`, `Tone`
`'neutral' | 'accent' | 'success' | 'warning' | 'danger'`, `BoxLength`
pixels from 0 to 4096 or a whole percent (`'50%'`), `RelativeTimeFormat`
`'long'` ("5 minutes ago"), `'short'` ("5m ago") or `'duration'` ("5m").
`IconName` is one of `add`, `delete`, `edit`, `refresh`, `search`,
`settings`, `check`, `close`, `info`, `warning`, `error`, `open-external`,
`copy`, `download`, `play`, `stop`, `more`, `filter`, `branch`, `file`,
`folder`, `terminal`, `agent`, `link`, `rocket`, `database`, `extension`,
`chat`, `schedule`, `spark`, `lock`, `notes`, and from catalogue 5 `mockup`
(a design preview), `pull-request`, `pull-request-merged`,
`pull-request-closed`, and the lifecycle glyphs `lifecycle-todo`,
`lifecycle-idea`, `lifecycle-ready`, `lifecycle-in-progress`,
`lifecycle-needs-input`, `lifecycle-blocked`, `lifecycle-paused`,
`lifecycle-done`, `lifecycle-failed` and `lifecycle-archived`. The pull request
and lifecycle glyphs draw in their state's colour unless a `tone` says
otherwise. Any other name draws the neutral extension mark, with a warning.

| Component | Catalogue | Holds | Props |
| --- | --- | --- | --- |
| `Stack` | 1 | any component | `gap?: Gap` · `align?: Align` |
| `Row` | 1 | any component | `gap?: Gap` · `align?: Align` · `justify?: Justify` · `wrap?: boolean` |
| `Text` | 1 | text, Text, Link, Code, Badge, RelativeTime, Icon, AgentIcon | `tone?: Tone` · `muted?: boolean` · `size?: Size` · `weight?: 'regular' \| 'medium' \| 'semibold'` · `truncate?: boolean` |
| `Heading` | 1 | text, Text, Link, Code, Badge, RelativeTime, Icon, AgentIcon | `level?: 1 \| 2 \| 3` |
| `Button` | 1 | text | `variant?: Variant` · `tone?: Tone` · `size?: Size` · `icon?: IconName` · `tooltip?: string` · `disabled?: boolean` · `onPress?: () => void \| Promise<void>` |
| `IconButton` | 1 | nothing | `icon: IconName` · `label: string` · `tooltip?: string` · `variant?: Variant` · `tone?: Tone` · `size?: Size` · `disabled?: boolean` · `onPress?: () => void \| Promise<void>` |
| `Badge` | 1 | text | `tone?: Tone` |
| `Card` | 1 | any component | `title?: string` · `description?: string` |
| `List` | 1 | ListItem only | `label?: string` |
| `ListItem` | 1 | any component | `title?: string` · `description?: string` · `icon?: IconName` · `current?: boolean` · `disabled?: boolean` · `onPress?: () => void \| Promise<void>` |
| `Input` | 1 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `placeholder?: string` · `type?: 'text' \| 'search' \| 'password'` · `maxLength?: number` · `invalid?: boolean` · `disabled?: boolean` · `onChange?: (value: string) => void` · `onSubmit?: (value: string) => void` |
| `Switch` | 1 | nothing | `label: string` · `checked?: boolean` · `defaultChecked?: boolean` · `disabled?: boolean` · `onChange?: (checked: boolean) => void` |
| `Select` | 1 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `placeholder?: string` · `options: SelectOption[]` · `disabled?: boolean` · `onChange?: (value: string) => void` |
| `Separator` | 1 | nothing | `orientation?: 'horizontal' \| 'vertical'` |
| `Progress` | 1 | nothing | `label: string` · `labelHidden?: boolean` · `value?: number` |
| `Spinner` | 1 | nothing | `label: string` · `labelHidden?: boolean` |
| `EmptyState` | 1 | any component | `title: string` · `description?: string` · `icon?: IconName` |
| `Link` | 1 | text | `href?: string` · `onPress?: () => void \| Promise<void>` |
| `Code` | 1 | text | `block?: boolean` |
| `Textarea` | 2 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `placeholder?: string` · `rows?: number` · `maxLength?: number` · `invalid?: boolean` · `disabled?: boolean` · `onChange?: (value: string) => void` · `onSubmit?: (value: string) => void` |
| `Checkbox` | 2 | nothing | `label: string` · `description?: string` · `checked?: boolean` · `defaultChecked?: boolean` · `disabled?: boolean` · `onChange?: (checked: boolean) => void` |
| `RadioGroup` | 2 | nothing | `label: string` · `labelHidden?: boolean` · `value?: string` · `defaultValue?: string` · `options: RadioOption[]` · `orientation?: 'vertical' \| 'horizontal'` · `disabled?: boolean` · `onChange?: (value: string) => void` |
| `Slider` | 2 | nothing | `label: string` · `labelHidden?: boolean` · `value?: number` · `defaultValue?: number` · `min?: number` · `max?: number` · `step?: number` · `showValue?: boolean` · `disabled?: boolean` · `onChange?: (value: number) => void` |
| `Field` | 2 | any component | `label: string` · `description?: string` · `error?: string` · `required?: boolean` |
| `Tabs` | 2 | Tab only | `label: string` · `value?: string` · `defaultValue?: string` · `onChange?: (value: string) => void` |
| `Tab` | 2 | any component | `value: string` · `label: string` · `icon?: IconName` · `disabled?: boolean` |
| `Collapsible` | 2 | any component | `title: string` · `description?: string` · `open?: boolean` · `defaultOpen?: boolean` · `disabled?: boolean` · `onChange?: (open: boolean) => void` |
| `Toolbar` | 2 | any component | `label: string` · `gap?: Gap` |
| `Grid` | 2 | any component | `columns?: number` · `minItemWidth?: 'xs' \| 'sm' \| 'md' \| 'lg'` · `gap?: Gap` |
| `Table` | 2 | nothing | `label: string` · `columns: TableColumn[]` · `rows: TableRow[]` · `sort?: TableSort` · `selectionMode?: 'none' \| 'single' \| 'multiple'` · `selected?: string[]` · `defaultSelected?: string[]` · `hasMore?: boolean` · `loading?: boolean` · `emptyText?: string` · `maxHeight?: MaxHeight` · `onSortChange?: (sort: TableSort) => void` · `onSelectionChange?: (selection: { keys: string[] }) => void` · `onRowAction?: (row: { key: string }) => void` · `onLoadMore?: () => void` |
| `Tree` | 2 | nothing | `label: string` · `items: TreeItem[]` · `selected?: string` · `defaultSelected?: string` · `expanded?: string[]` · `defaultExpanded?: string[]` · `maxHeight?: MaxHeight` · `onSelect?: (item: { key: string }) => void` · `onToggle?: (item: { key: string; expanded: boolean }) => void` · `onAction?: (item: { key: string }) => void` |
| `Markdown` | 2 | nothing | `content: string` |
| `CodeView` | 2 | nothing | `code: string` · `language?: string` · `label?: string` · `lineNumbers?: boolean` · `wrap?: boolean` · `maxHeight?: MaxHeight` |
| `Image` | 2 | nothing | `src: string` · `alt: string` · `size?: 'xs' \| 'sm' \| 'md' \| 'lg' \| 'full'` · `fit?: 'contain' \| 'cover'` · `rounded?: boolean` |
| `KeyValue` | 2 | nothing | `label?: string` · `items: KeyValueItem[]` |
| `Callout` | 2 | any component | `tone?: Tone` · `title?: string` · `icon?: IconName` |
| `Skeleton` | 2 | nothing | `shape?: 'text' \| 'block' \| 'circle'` · `lines?: number` · `label?: string` |
| `RelativeTime` | 3 | nothing | `at: number` · `format?: RelativeTimeFormat` · `tone?: Tone` · `muted?: boolean` |
| `Box` | 4 | any component | `direction?: 'row' \| 'column'` · `gap?: Gap` · `padding?: Gap` · `paddingX?: Gap` · `paddingY?: Gap` · `margin?: Gap` · `align?: Align` · `justify?: Justify` · `wrap?: boolean` · `grow?: boolean` · `shrink?: boolean` · `width?: BoxLength` · `height?: BoxLength` · `minWidth?: BoxLength` · `minHeight?: BoxLength` · `maxWidth?: BoxLength` · `maxHeight?: BoxLength` · `columns?: number` · `scroll?: 'x' \| 'y' \| 'both'` · `border?: boolean \| Tone` · `radius?: 'none' \| 'sm' \| 'md' \| 'lg' \| 'full'` · `background?: 'none' \| 'muted' \| 'card' \| Tone` |
| `Board` | 5 | Lane only | `label: string` · `onMove?: (move: BoardMove) => void` |
| `Lane` | 5 | BoardCard and LaneFoot only | `id: string` · `title: string` · `count?: number` · `icon?: IconName` · `emptyText?: string` · `acceptsDrop?: boolean` |
| `LaneFoot` | 5 | any component | none |
| `BoardCard` | 5 | text, Text, Code, Badge, RelativeTime, Icon, AgentIcon, and from catalogue 6 one Menu | `id: string` · `title: string` · `description?: string` · `selected?: boolean` · `draggable?: boolean` · `onPress?: () => void \| Promise<void>` |
| `AgentIcon` | 5 | nothing | `cli: string` · `model?: string` |
| `Icon` | 5 | nothing | `name: IconName` · `label?: string` · `tone?: Tone` |
| `StackedProgress` | 5 | nothing | `label: string` · `labelHidden?: boolean` · `done: number` · `inReview?: number` · `inProgress?: number` · `remaining?: number` |
| `AgentPicker` | 6 | nothing | `label: string` · `cli?: string` · `model?: string` · `effort?: string` · `disabled?: boolean` · `onChange?: (choice: AgentChoice) => void` |
| `Dialog` | 6 | any component | `title: string` · `open?: boolean` · `onClose: () => void` · `confirmLabel?: string` · `confirmTone?: 'accent' \| 'danger'` · `onConfirm?: () => void \| Promise<void>` · `cancelLabel?: string` |
| `Drawer` | 6 | any component | `title: string` · `open?: boolean` · `onClose: () => void` |
| `DateTimeInput` | 6 | nothing | `label: string` · `labelHidden?: boolean` · `value?: number \| null` · `defaultValue?: number \| null` · `min?: number` · `max?: number` · `invalid?: boolean` · `disabled?: boolean` · `onChange?: (at: number \| null) => void` |
| `Menu` | 6 | MenuItem, and one Button or IconButton | `label: string` · `open?: boolean` · `onOpenChange?: (open: boolean) => void \| Promise<void>` |
| `MenuItem` | 6 | nothing | `label: string` · `icon?: IconName` · `tone?: 'neutral' \| 'danger'` · `disabled?: boolean` · `onSelect?: () => void \| Promise<void>` |

More of the shapes, as BuildDog checks them:

- `SelectOption` is `{ value, label, disabled? }`; `RadioOption` adds
  `description?`. `TableColumn` is `{ key, label, align?, width?, minWidth?,
  hideBelow?: 'sm' | 'md', sortable? }` (a column with `hideBelow` drops out
  below 360 or 480 pixels); `TableRow` is `{ key, cells, disabled? }`, a cell
  being text, a number, a boolean, null, or `{ type: 'relative', at, format?
  }`; `TableSort` is `{ column, direction: 'asc' | 'desc' }`. `TreeItem` is
  `{ key, label, description?, icon?, disabled?, hasChildren?, children? }`.
  `KeyValueItem` is `{ label, value, tone?, code? }`.
- `Progress`'s `value` is 0–100 (none: it runs without an end); `Grid` and
  `Box` take 1–6 `columns`; `Textarea`'s `rows` is 2–20; `Skeleton`'s `lines`
  1–10.
- A `Slider` has at most 1001 stops: a `step` finer than that over its range
  is widened.
- `CodeView` takes `lineNumbers`, and BuildDog does not draw line numbers yet.
- `Link`'s `href` is `https:`, `http:` or `mailto:`. `Image`'s `src` is a
  PNG, JPEG or WebP file in the extension (a relative path, never a URL), at
  most 8 MiB.
- A `ListItem` with `onPress` is one press target: it cannot hold another
  control.
- `Tabs` holds only `Tab`, `List` only `ListItem`, and `Menu` only
  `MenuItem` and its one button; each item lives only there.
  So do a board's parts: `Board` holds only `Lane`, a `Lane` holds only
  `BoardCard` and `LaneFoot`, and each lives only there.

## Boards

A `Board` draws its lanes side by side, as BuildDog's own boards do. When the
lanes do not fit, the board's row scrolls rather than squeezing a lane below a
card's width. Each `Lane` has an `id` and a `title`. Its count is the number of
cards that it holds unless `count` says otherwise, and `emptyText` is what an
empty lane says. A lane's `icon` sits before its title, and the lifecycle
glyphs are there for a lane that is a stage of work. A `LaneFoot` is drawn
under the lane's cards, outside their scroll, for one control such as a field
that adds a card.

```tsx
import {
  atom,
  read,
  set,
  update,
  Board,
  Lane,
  LaneFoot,
  BoardCard,
  AgentIcon,
  Icon,
  Text,
  Input,
} from '@builddog/extension-sdk/components'

type Task = { id: string; title: string }

// Each task has an id of its own; its title is only for show.
const tasks = atom('tasks', { 't1': { id: 't1', title: 'Write the tests' } } as Record<string, Task>, {
  persist: 'workspace',
})
// Each lane holds its tasks' ids, in order.
const lanes = atom('lanes', { todo: ['t1'], doing: [], done: [] } as Record<string, string[]>, {
  persist: 'workspace',
})
const draft = atom('draft', '')

function add(title: string) {
  const id = `t${Object.keys(read(tasks)).length + 1}`
  update(tasks, (old) => ({ ...old, [id]: { id, title } }))
  update(lanes, (old) => ({ ...old, todo: [...old.todo, id] }))
  set(draft, '')
}

export default function Panel() {
  const now = read(lanes)
  const all = read(tasks)
  return (
    <Board
      label="Tasks"
      onMove={({ cardId, toLaneId, index }) =>
        // Fresh state, and the card found by its id in whichever lane holds it.
        update(lanes, (old) => {
          const next = Object.fromEntries(
            Object.entries(old).map(([id, cards]) => [id, cards.filter((each) => each !== cardId)]),
          )
          next[toLaneId] = [...next[toLaneId].slice(0, index), cardId, ...next[toLaneId].slice(index)]
          return next
        })
      }
    >
      <Lane id="todo" title="To do" icon="lifecycle-todo" emptyText="Nothing to start">
        {now.todo.map((id) => (
          <BoardCard key={id} id={id} title={all[id].title} draggable>
            <AgentIcon cli="claude-code" model="opus" />
            <Text>opus</Text>
            <Icon name="pull-request" label="Pull request open" />
          </BoardCard>
        ))}
        <LaneFoot>
          <Input
            label="New task"
            labelHidden
            placeholder="Add a task"
            value={read(draft)}
            onChange={(text) => set(draft, text)}
            onSubmit={add}
          />
        </LaneFoot>
      </Lane>
      {/* "doing" and "done" are drawn the same way. */}
    </Board>
  )
}
```

A card is one press target. Its `title` clamps to two lines and its
`description` to two more. Its children are its footer, a single line that
never wraps: the first `Text`, or the first run of text, takes the room that
the marks leave and truncates, so whatever follows it sits at the end of the
line. A footer holds text, `Text`, `Code`, `Badge`, `RelativeTime`, `Icon` and
`AgentIcon`, and never a control, because the card is the control.

An `Icon` or `AgentIcon` in a card is never a control or a tab stop of its
own. Its tooltip shows when a pointer rests on it, and its words (an `Icon`'s
`label`, or an `AgentIcon`'s agent and model) reach a screen reader as part of
the card's description. An `Icon` with no `label` is decoration. `AgentIcon`'s
`cli` is the runtime's id, such as `claude-code`, `codex` or `opencode`, and
an id that BuildDog has no mark for draws the terminal mark.

A card with `draggable` moves. The person drags it to another lane, or to
another place in its own lane, and a line shows where it will land. A lane
with `acceptsDrop={false}` refuses cards, and it dims while a card is in
flight. From the keyboard, Option and an arrow key (Alt off macOS) move the
focused card one step: up and down within its lane, and left and right to the
next lane that accepts it. A key that is held down moves the card once, not
again for each repeat. Focus stays on the card, and the move is announced. A
draggable card's context menu also offers "Move to" each other lane that
accepts it, after the panel's own items, and that moves the card to the end of
the lane.

Either way, the panel hears one `onMove({ cardId, fromLaneId, toLaneId, index
})`, where `index` is the card's place in the lane it lands in, counted
without the card. A drag sends it on the drop, and each key press sends its
own move at once, so a board stays far inside the message budget. Moves reach
the panel in the order that the person made them, so a move that takes a card
back is sent too, even before the panel has drawn the move that it undoes.
BuildDog draws each card where it was moved until a render of the panel's has
handled the move, so the panel should apply the move to its state in the
handler. If the panel puts the card somewhere else, the card goes there and
its place is announced. A board with no `onMove` does not move its cards.

Two rules keep a board's state whole. Apply each move to fresh state, with
`update(lanes, (old) => …)`, never to the lanes that the last render read:
two moves can reach the handler before the panel renders again. And find the
card by its id in whichever lane holds it, rather than trusting `fromLaneId`,
which says where the person saw the card. A handler that breaks either rule
can put one card in two lanes, and a board whose ids repeat is drawn as a
placeholder.
A press on a card does not grant a gesture, because a press that lands at the
end of a drag is not one.

Lane ids must be unique on the board, and card ids must be unique across all
of its lanes, because a move names a card and two lanes by id. A board whose
ids repeat is drawn as a placeholder, with a warning. An id is up to 128
letters, digits or `_ . : @ / # -`, so give each card an id of its own and keep
its title for show.

The testing kit moves a card as the person would: `await view.move({ label:
'Write the tests' }, { toLaneId: 'doing', index: 0 })`. It refuses what
BuildDog would refuse: a card without `draggable`, a lane that refuses drops,
an index out of range, or a board with no `onMove`. A move to where the card
already is sends nothing, as in BuildDog. A card has the role `button` only
when it has an `onPress`.

`StackedProgress` is the board's progress: the share of work that is `done`,
`inReview`, `inProgress` and `remaining`, in one bar. Its `label` names it, and
a screen reader hears the counts.

## Menus

A `Menu` is BuildDog's own menu. It opens from the one `Button` or
`IconButton` that it holds, and it lists its `MenuItem`s under it.

```tsx
<Menu label="Actions for this task">
  <IconButton icon="more" label="More" />
  <MenuItem label="Rename" icon="edit" onSelect={rename} />
  <MenuItem label="Delete" icon="delete" tone="danger" onSelect={remove} />
</Menu>
```

The button opens the menu, so its own `onPress` is never called and is dropped
with a warning. BuildDog keeps whether the menu is open, unless you give it
`open`: then the person's opening and closing show at once and call
`onOpenChange(open)`, and the panel's `open` is what it draws next, as a
controlled Collapsible's is. The button is drawn as it would be anywhere else. It is
disabled when the menu holds no items. An item with `tone="danger"` is drawn in
the destructive ink. A disabled item is shown and skipped by the keyboard, and
an item with no `onSelect` is disabled too. Choosing an item closes the menu and
gives focus back to the button. A press on an item grants a gesture when the
item has stood still, as a press on a button does, and an item is drawn only
while its menu is open, so it stands still from the moment that the menu opens.

A `Menu` with no button is a context menu. It must be a direct child of a
`BoardCard` or a `ListItem`, and each holds one at most. The person opens it
with a right-click on the card, or with Shift+F10 or the context menu key while
the card has focus, so a card or row with a context menu takes focus even when
it has no `onPress`. The menu is reached through the card, not drawn inside it,
so the card stays one control. Screen readers hear Shift+F10 as the card's key
shortcut. A disabled `ListItem` does not open its menu.

The testing kit chooses as the person does: `await view.choose({ label: 'More'
}, 'Delete')`, or `view.choose({ label: 'Write the tests' }, 'Delete')` for a
card's context menu. A menu's items are not drawn until it opens, so `find`
does not reach them. `choose` refuses a disabled item, an item with no
`onSelect`, a disabled button, and a label that the menu does not hold, and it
names the items that the menu does hold. A `press` on a menu's button is
refused, because the button opens the menu.

## Dialogs

A `Dialog` is BuildDog's own modal, drawn over the panel and bounded by it: its
scrim covers the panel and nothing else of the window, and a dialog wider or
taller than the panel scrolls inside it. Its children are its body.

```tsx
const confirming = atom(false)

<Button tone="danger" onPress={() => set(confirming, true)}>Delete…</Button>
<Dialog
  title="Delete this task?"
  open={read(confirming)}
  onClose={() => set(confirming, false)}
  confirmLabel="Delete"
  confirmTone="danger"
  onConfirm={async () => {
    await remove()
    set(confirming, false)
  }}
  cancelLabel="Keep it"
>
  <Text>Its branch is deleted too.</Text>
</Dialog>
```

A dialog is controlled. BuildDog shows it while `open` is true. Escape, the
close button, a click on the scrim and the cancel button all close it at once
and call `onClose`, numbered by the edit protocol, so a render that has not
handled the close leaves it closed. A render that has handled it is the panel's
word, so the panel can open it again. Confirming does not close it: the panel
sets `open` to false when the work is done, and can keep it open while the work
runs.

A panel cannot make a dialog that the person cannot leave. BuildDog always
draws the dialog's close button and always honours Escape, so `onClose` is
required, as a drawer's is. A dialog without one is not drawn, and the tree
check says so.

It has up to two actions. The confirm button is drawn when the dialog has both
a `confirmLabel` and an `onConfirm`, and `confirmTone="danger"` draws it as a
destructive button. The cancel button is drawn when it has a `cancelLabel`,
and it closes the dialog as the close button does. The confirm button takes focus as the dialog
opens, so Enter answers it, and focus goes back to what opened the dialog when
it closes. A confirm grants no gesture: the panel words the dialog's buttons,
and could change them while the person reads. A pressable `ListItem` or a
`BoardCard` cannot hold a dialog.

The testing kit closes a dialog with `await view.dismiss({ role: 'dialog' })`
and confirms it with `view.confirm({ role: 'dialog' })`. A closed dialog's body
is not drawn, so `find` does not reach it, and `valueOf` answers whether it is
open. `dismiss` refuses a dialog that is closed. `confirm` refuses a
dialog that is closed or draws no confirm button.

## Drawers

A `Drawer` is BuildDog's own drawer, sliding in from the right of the panel and
bounded by it, for something to read or work on beside what the person was
doing: a task's detail, a run's log, a message.

```tsx
const shown = atom<string | null>(null)

<Drawer title={task.title} open={read(shown) === task.id} onClose={() => set(shown, null)}>
  <Markdown content={task.body} />
</Drawer>
```

Its title wraps, because a drawer's title is usually content, such as a task's
own words, and a truncated one would hide what the drawer is about. Its
children are its body, which scrolls under the title. It is controlled in the
same way as a dialog. Escape, a click on the scrim and the close button all
close it at once and call `onClose`, numbered, and a render that has not
handled the close leaves it closed. `onClose` is required: a drawer always has
those three ways out. Focus goes into the drawer as it opens, and back to what
opened it once it has slid shut. Its scrim covers the panel, and the rest of
the window keeps working and scrolling.

The testing kit closes a drawer with `await view.dismiss({ role: 'dialog' })`.
A closed drawer's body is not drawn, and `valueOf` answers whether it is open.

In a surface that a worker writes as data, a Drawer's, a Dialog's or a
Menu's `open` is one path under `/view`, the viewer's own data. So keep one
drawer outside a list, as above, and keep which item it shows under `/view`.
A drawer with a bound `open` in each item of a list would open on every item
at once, and the message that holds one is refused.

## Moments

`DateTimeInput` takes a moment with the day and time fields of BuildDog's own
schedule editor, never a calendar of the panel's making.

```tsx
const startAt = atom<number | null>(null)
// The start of today, read once as the panel loads.
const today = new Date().setHours(0, 0, 0, 0)

<DateTimeInput
  label="Start at"
  value={read(startAt)}
  min={today}
  onChange={(at) => set(startAt, at)}
/>
```

Give `min` and `max` values that stay put between renders. A bound read from
`Date.now()` during a render moves on every render, so the earliest moment that
the person can choose moves under them while they type.

The value is an instant: milliseconds since 1970 UTC, the number that
`Date.now()` returns and that `RelativeTime`'s `at` takes, or null for none. An
instant was chosen over a local date and time with a zone because it means one
moment wherever it is read. The panel draws in the window, but its worker may
run on another machine or in another zone, and a schedule, a deadline or a
"start at" is a moment, not a reading on one clock. The fields show it in the
zone of the person's machine, which is the clock that the person reads.

The fields set a day and a minute, so a moment that the person makes is on a
whole minute. Nothing is sent while the person types. The day field sends its
day when Enter is pressed or focus leaves it, and an empty or half-typed day is
ignored, so the field shows the moment again. The time field reads what was
typed ("9", "9:30", "9pm", "21:00") in the same way, as in the schedule editor.
With no value the day field is empty, and choosing a day uses the time of day
that the time field shows. The clear button beside the fields sends null, and
it is the only way to clear the moment.

`min` and `max` are instants too. The date field offers only the days between
them, and a moment outside them is brought to the nearer end when it is sent.
Because the fields reach only whole minutes, a `min` that is not on a whole
minute is rounded up to the next one and a `max` is rounded down. When no whole
minute lies between them (12:00:20 to 12:00:40), every moment is refused, and
only the clear button still works. After each send the fields show the moment
that was kept, even when bringing it inside the bounds left it as it was and
nothing went out.

The testing kit sets one as the person does: `await view.setDateTime({ label:
'Start at' }, at)`. It refuses a moment that is not on a whole minute in the
zone that the test runs in, brings one outside `min` and `max` to the nearer
end (rounded inward to the whole minute), refuses every moment when no whole
minute lies between them, and takes null to clear it.
`valueOf` answers the moment, or null.

## Choosing an agent

`AgentPicker` is BuildDog's own agent and model picker, the one that the
composer opens, never a copy of it. Its trigger is a 26px button with the
runtime's mark and the model's name. It opens the picker that a person already
knows: the runtimes down the side, a search across all of them, their starred
models, and the effort for the model chosen.

```tsx
import { atom, read, set, AgentPicker, type AgentChoice } from '@builddog/extension-sdk/components'

const agent = atom<AgentChoice>('agent', { cli: 'claude-code' }, { persist: 'workspace' })

export function AgentRow() {
  return <AgentPicker label="Agent for new tasks" {...read(agent)} onChange={(choice) => set(agent, choice)} />
}
```

The choice is `{ cli, model?, effort? }`: the runtime's id, the model's id, and
the effort level's id. The `cli` and `model` are the ids that the conversation
service's `create` takes, and so is the `effort`, so a worker can hand the
whole choice straight to it. The picker offers only the effort levels that a
chat on each runtime runs, the same ones that `create` takes. A choice of
another runtime carries no effort from the old one, because each runtime has
levels of its own.

BuildDog lists the chat runtimes that the panel's own machine can start a chat
on, the same ones that the composer offers. The panel never sees the list, and
it needs no permission to show the picker: it hears only the choice that the
person makes. Its extension runs on that same machine, so a chat that it starts
with the choice runs where the list was read. A worker that wants the list
itself calls `listChatRuntimes`, which needs `providers:read`. Stars and recent
models are the person's own, kept by BuildDog, and a panel never reads them.

The picker is a value control. With `cli` and `onChange` it is controlled: each
choice goes to the panel numbered, and BuildDog keeps the person's choice on
screen until a render of the panel's has handled it. With no `cli` the trigger
stands on the first runtime offered and nothing is sent until the person
chooses. A picker with no `onChange` is disabled, since the panel would hear
nothing: with a `cli` it shows that choice, and without one it shows the first
runtime. With no runtime at all on the machine, the trigger is disabled and says
so.

The testing kit chooses as the person does: `await view.pick({ label: 'Agent
for new tasks' }, { cli: 'codex' })`. It lists `chatRuntimes` (a `mountPanel`
option) and refuses a runtime that is not installed there, unless it is the one
already chosen, a model that the runtime does not list, a disabled picker, and
a picker with no `onChange`. `valueOf` answers the choice, or null
when the panel gave none.

## Surface panels: drawn from what the worker sends

A surface panel is a components panel that the extension's worker owns. The
worker sends its layout and its data, as a surface in A2UI 1.0, and every
BuildDog client draws it with its own controls. No code of the extension runs
in a client: a press is a named action that reaches the worker, or one of the
catalogue's functions that changes only the viewer's own data. Start from the
`surface-panel` template.

### The manifest

A panel with `"ui": "surface"` and no `entry`, in an extension with a worker:

```json
{
  "tier": "worker",
  "main": "src/main.ts",
  "contributes": { "panels": [{ "id": "tasks", "title": "Tasks", "icon": "check", "ui": "surface" }] }
}
```

### Defining the panel

`@builddog/extension-sdk/surfaces` has one builder for each component of the
catalogue, typed from it, and `definePanel`. The worker hands the panel to
`studio.registerPanels` (the `api-main` topic).

```ts
import { action, bind, definePanel, each, List, ListItem, Stack, Heading } from '@builddog/extension-sdk/surfaces'

const tasks = definePanel<{ tasks: Array<{ id: string; title: string }> }>({
  id: 'tasks',
  layout: Stack({
    gap: 'md',
    children: [
      Heading({ text: 'Tasks' }),
      List({
        label: 'Tasks',
        children: each('/tasks', 'id', ListItem({ title: bind('title'), onPress: action('task.open', { context: { id: bind('id') } }) })),
      }),
    ],
  }),
  load: async (workspaceId) => ({ tasks: [] }),
  // A key with no value is left out: null would remove it on the way to the viewer.
  view: ({ args }) => (typeof args === 'string' ? { open: args } : {}),
  actions: {
    'task.open': ({ context, view }) => view.write('/view/open', context.id as string),
  },
})

export function activate(studio) {
  if (studio.supports('surface-panels')) studio.registerPanels([tasks])
}
```

JSX is the same builders: set `jsxImportSource` to
`@builddog/extension-sdk/surfaces`. BuildDog loads a worker as written with its
types stripped, and does not compile JSX in it, so use JSX in a bundled worker
and in tests, and the builders in a worker that loads from source.

- `bind('/tasks')` binds a prop to the data. A path inside a template is
  relative to the item: `bind('title')`.
- `each(path, key, item)` draws one `item` for each entry of a list. `key` is
  required: a path, relative to the item, whose value identifies it, so a row
  keeps its state when the list changes.
- `call('formatDate', { value: bind('/at'), format: 'd MMM' })` computes a
  value with one of the catalogue's functions, in the viewer's language.
- `action('task.move', { context })` is a press for the worker: its context is
  resolved against the data where it was pressed, and what a control reports
  (a board's move) arrives as `context.$event`.
- `set(path, value)`, `toggle(path)` and `clear(path)` change the viewer's own
  data and send nothing. They, `openUrl`, `openChat` and `openFile` change
  something, so they are allowed only as a press.
- `call('equals', { a, b })`, `call('includes', { list, value })` and
  `call('not', { value })` compare and change nothing, so they go anywhere: a
  card's `selected`, a `visible`, a check.
- `checks` on a Button, IconButton or MenuItem disables it while a check
  fails; on an Input, Textarea or DateTimeInput it marks it as invalid.

Every component gets an id from where it stands (`root`, `root_0`,
`root_0_item`), or the `id` you give it, which must be an identifier. A Lane
and a BoardCard name your lane and card with `laneId` and `cardId`, since `id`
is the component's own. The layout is checked when `definePanel` runs, and an
error names the component: a prop that it does not take, a value that it
refuses, a child that it cannot hold, a function with side effects outside a
press, a relative path outside a template, a regular expression that is not a
safe pattern of at most 256 characters, an overlay that the reader would
refuse (below), and the limits below.

### Overlays: one outside the list, and the chosen item under /view

A Dialog's and a Drawer's `open` is bound to a path under `/view`, and so is a
Menu's when it has one. The component writes that path itself as the person
closes it, so its `onClose` (a Menu's `onOpenChange`) is an `action` for the
worker or is left out, never `set` or another function. An overlay with a
bound `open` is never drawn for each item of a template, where every item
would share the path. So the pattern is one overlay outside the list, and the
chosen item under `/view`:

```ts
const chosen = call('equals', { a: bind('key'), b: bind('/view/selected') })

Stack({
  children: [
    List({
      label: 'Tasks',
      children: each('/tasks', 'key', ListItem({ title: bind('title'), current: chosen, onPress: action('task.open', { context: { key: bind('key') } }) })),
    }),
    // One drawer. It reads the shared model, so a change that someone else makes shows in it at once.
    Drawer({
      title: 'Task',
      open: bind('/view/drawer'),
      children: [each('/tasks', 'key', Text({ text: bind('notes'), visible: chosen }))],
    }),
  ],
})
```

A Menu without a bound `open`, such as a card's context menu, keeps its state
in the window and may be on every item.

A closed overlay is still drawn, so a required prop of it, or of what it
holds, must still find a value that it takes: a Drawer whose `title` is bound
to an empty path is a placeholder even while it is closed. Give a closed
overlay a literal title, or start the view with one. `check` and the headless
viewer say so in a sentence when they see it.

### Data: the shared model and each viewer's view

- **The shared model** belongs to the panel and one workspace: what every
  viewer sees. `load` reads it when the first viewer of a workspace opens the
  panel. `panel.model(workspaceId)` reads it and changes it at any time:
  `read(path)`, `write(path, value)`, `remove(path)`, `replace(model)` and
  `update(draft => …)`. Each write measures the whole model once, so make many
  changes in one `update`. A panel with a `load` refuses a write until the model
  has loaded, so a worker that writes outside an action, from a timer or an
  event, first awaits `ready()`, which loads it once. A handler's model is
  always loaded. A change goes out to every viewer as the smallest
  partial updates, and a list that changes length is sent whole. The shared
  model may not hold the key `view`.
- **The view** is each viewer's own, under `/view`: which drawer is open, what
  it has typed, which task it looks at. `view` makes it when the viewer opens
  the panel, from what `openPanel` handed it (`args`). Opening a panel again
  with new `args` starts its view again. A view is at most 32 KiB.
- The worker writes a viewer's view whenever it likes: with the `view` that an
  action's handler is handed (which keeps working once the handler is done),
  with `panel.view(viewerId)` for one viewer (`panel.viewers()` lists them),
  or with `panel.views(workspaceId)` for every viewer of a workspace. Each
  takes `write(path, value)` and `remove(path)`. So the worker can open a
  drawer in answer to an action, or close it when its task is deleted.
- The model and the view share their verbs: `write` and `remove` a path,
  `replace` and `update` a whole model. The layout's presses keep the
  catalogue's names, `set`, `toggle` and `clear`, since they run in the
  viewer.
- **Keep drafts in paths that the worker does not write.** A write to a path
  under `/view` replaces what the viewer had there, including what the person
  typed. The viewer keeps its own value at every path that the worker does not
  write, through any update and a dropped connection. To empty a form after
  an action, remove its path (`view.remove('/view/draft')`): an Input, a
  Textarea and the other value controls show their default, or else empty,
  when their path holds nothing, and the worker holds nothing that a reconnect could write over
  what the person is typing.

### Actions

Every action is numbered, and the worker answers every one: applied, or
refused with a sentence that the viewer shows. A handler is handed the
action's `name`, its resolved `context`, the `viewer` (its id, and the
invoker: the client and what it was granted), the `workspaceId`, the shared
`model`, the viewer's `view`, and `edit`, the answer. Returning applies the
action. `edit.refuse('A sentence for the person.')` refuses it: a change that
the viewer drew ahead, such as a moved card, goes back, and the sentence is
shown.

BuildDog refuses an action for you, with a sentence, when the viewer may only
look (a paired device without `extension:operate`), when the panel has no
handler for it ("This panel cannot do that."), and when the handler throws
("The extension could not do this."). A viewer's actions are handled one
after another. A handler has 30 seconds: past them, the action is refused
("The extension took too long to do this."), the viewer's next action is
handled, and an `apply` or `refuse` that the handler calls later does
nothing. Hand slow work to a promise that the handler does not await, and
write the result to the model when it is done.

A board's move arrives as `context.$event`: `{ cardId, fromLaneId, toLaneId,
index, beforeCardId }`. Place the card in front of the card whose key is
`beforeCardId`, or at the end of the lane when it is null. `index` is where it
was drawn, which differs from its place in the data when cards are hidden.
The viewer draws the move at once and keeps it drawn until the worker
answers.

### Testing

`openSurface` from `@builddog/extension-sdk/testing` opens the panel in a
headless viewer that runs BuildDog's own surface reader, as a client does, and
draws its tree in the same test window as `mountPanel`: `find`, `press`,
`move`, `type`, `choose`, `dismiss`, `confirm`, `valueOf` and `tree()`. A
press that a test makes counts as a person's, so `openUrl`, `openChat` and
`openFile` run from it, and the viewer records what they opened. Hand it the
fake main host that the worker activated against, or the panel itself.

```ts
const fake = createFakeMainHost({ manifest })
activate(fake.host)
const one = await openSurface(fake, { panelId: 'tasks' })
const two = await openSurface(fake, { panelId: 'tasks' })
await one.type({ label: 'New task' }, 'Water the plants')
await one.press({ role: 'button', text: 'Add' })
await two.settled()
assert.ok(two.find({ type: 'ListItem', label: 'Water the plants' }))
```

It reads the viewer's copy of the data (`read('/view/draft')`), what came down
(`received`) and went up (`sent`), the worker's refusals with their sentences
(`refusals`), the actions that wait for an answer (`pendingEdits`), and what
the reader refused (`errors`). `hold()` and `release()` stand in for a slow
connection: a move is drawn while what the worker sent is held, and a refused
one goes back on `release()`. `check` opens each surface panel the same way, once for each
scenario in `<panel id>.check.ts` beside the worker, made with
`defineSurfaceCheck`, on a worker activated afresh each time.

### The limits of a surface panel

| Limit | |
| --- | --- |
| Components in a layout | 5000 |
| Depth of a layout | 64 |
| One message (the layout, or a snapshot of the data) | 512 KiB measured, 50,000 objects and lists, 128 deep |
| A shared model | 448 KiB measured, 40,000 objects and lists, 100 deep |
| A viewer's view | 32 KiB measured |
| Updates to the viewers | at most one batch every 50 ms for each workspace |

The model and the view together fit one 512 KiB message, which is how a new
viewer receives them. A list that can grow without bound is the worker's to
cap: keep the newest, and give the lane or the list its real count.

### The data form

What the builders write is the catalogue's second form, which a surface
carries. The catalogue's A2UI document ships in the package as
`@builddog/extension-sdk/components.catalog.json`, and its id is
`builddog/catalog/7`. The id carries the version, because A2UI matches a
catalogue by its id alone. A client that is asked to draw a surface written
for another id says so in a sentence and draws nothing.

A surface is a flat list of components by id, with one whose id is `root`, and
a data model. The rules that differ from the JSX form:

- A component that holds text takes it as `text`. A component that holds
  other components takes their ids as `children`, in order.
- A Lane's and a BoardCard's `id` names your lane or card, and A2UI keeps
  `id` for the component itself, so in a surface they are `laneId` and
  `cardId`. Like any prop, they may be bound to the item of a template.
- A callback prop (`onPress`, `onChange`, `onClose`) is an action: an event
  for the worker, `{"event": {"name": "task.open", "context": {"id": {"@path":
  "id"}}}}`, whose context is resolved against the data when it is pressed; or
  a call of one of the catalogue's functions on the client.
- Any prop may be bound to the data model, `{"@path": "/tasks/0/title"}`, or
  computed by a function, `{"@call": "formatNumber", "args": {...}}`.
- A value control whose value prop is bound (an Input's `value`, a Switch's
  `checked`) writes what the person types into the viewer's own copy of the
  data at once. Nothing is sent: the worker reads the value with the next
  event whose context names it.
- A list drawn from data is a template, `{"componentId": "row", "path":
  "/tasks", "key": "id"}`, with paths inside it relative to each item. `key`
  is required: it is a path, relative to the item, whose value identifies the
  item. A row keeps what the person typed into it, and its own controls, when
  the list is reordered or an item is added before it.
- `set(path, value)`, `toggle(path)` and `clear(path)` are functions that
  change the viewer's own data and send nothing. Use them for what belongs to
  one viewer, under `/view`: which drawer is open, which tab is shown.
- `@checks` on a Button, IconButton or MenuItem disables it while a check
  fails, and the first failing check's message is its tooltip. On an Input,
  Textarea or DateTimeInput a failing check marks it as invalid. The checks
  are `required`, `regex`, `length`, `numeric` and `email`, combined with
  `and`, `or` and `not`. `and` and `or` take at most 64 values. A `regex`
  pattern is written out and is at most 256 characters. It may hold literals,
  escapes, character classes such as `[A-Z]`, anchors, and quantifiers on one
  of these, with at most two long quantifiers. It has no groups and no `|`:
  write `[A-Z]{2}-\d{4}`, not `(AB|CD)-\d{4}`. It is tested against at most
  2,000 characters.
- `equals(a, b)` is true when the two values are the same, and objects and
  lists compare by what they hold. `includes(list, value)` is true when the
  list holds an item that equals the value, and `not(value)` turns a boolean
  round. They change nothing, and each comparison is charged to the work
  that a view may take. With them a row reads the viewer's own data: a
  ListItem whose `current` is `{"@call": "equals", "args": {"a": {"@path":
  "id"}, "b": {"@path": "/view/selected"}}}` marks the row that this viewer
  chose.
- `formatString`, `formatNumber`, `formatCurrency`, `formatDate` and
  `pluralize` compute text in the viewer's language, and `openUrl` opens a
  link, only from a press. `formatString` puts in text, numbers and booleans,
  never a whole object or list, and a `formatDate` pattern is at most 64
  characters.
- `set`, `toggle`, `clear` and `openUrl` change something, so they may be
  called only inside an action. A surface that calls one in a prop, a text, a
  `visible` or a check is refused.

A message that the catalogue refuses (an unknown prop, a value of the wrong
kind) is refused whole, with a sentence, and the surface stays as it was.

## Limits

One render is checked whole before BuildDog draws it. Structure and these limits
refuse a render, and then the last good one stays on screen and the panel's
log says why (a test's `errors`):

| Limit | |
| --- | --- |
| Nodes (components and texts) | 5000 |
| Depth | 64 |
| Size (text lengths plus a fixed cost per node and prop) | 512 KiB |
| A text | 16 KiB |
| A label, title, description or placeholder | 1024 characters |
| Props on one component | 32 |
| `Select` options | 500: more refuses the whole render |

A component's own data over its cap draws that component alone as a
placeholder, with a warning, and the rest of the panel draws:

| Data | Cap |
| --- | --- |
| A `Table`'s columns, rows | 32, 5000 |
| A `Tree`'s items (every level), depth | 2000, 16 |
| `RadioGroup` options | 50 |
| `KeyValue` items | 200 |
| `Markdown` and `CodeView` text | 64 KiB |

Renders are sent at most about once a frame, and share a budget of 640 KiB a
message and 200 messages every 10 seconds. Stored atoms have a budget of their
own, 640 KiB a write and 60 writes every 10 seconds; BuildDog splits a large
change across writes to fit.

## Isolation

The panel's module runs in a hidden, sandboxed frame of its own, as every
surface does: no network, no Node, nothing of BuildDog's window, and no DOM it
can show. The frame is not drawn at all, so nothing in it can take the
keyboard; its timers are kept by the window, so they run on time though the
frame is not drawn. Peer connections (WebRTC) are not there to build, in the
frame or in a frame it makes, and a frame it makes runs no script. All it hands BuildDog is the tree, which comes from the extension's
code and so is untrusted: BuildDog checks every render against the catalogue,
keeps only the props it knows, and draws them with its own controls. A press
runs only a handler bound in the tree on screen; links open only in the system
browser, after the gesture rule; images are only the extension's own files.
What the panel calls is checked at BuildDog's gate as the extension and as
whoever opened the panel.

## Clients

A components panel draws in the desktop window and in a paired desktop's
window, by the same path as every extension frame. `shell.openExternal` opens
on the machine the window is on. `env.client` says `'desktop'`, or `'web'` in
a browser tab: the web client draws extension surfaces by the same path, but
only from a BuildDog that hosts extensions, and the standalone web server does
not host them yet, so a browser tab served by it shows none. The phone does
not show extension panels.
