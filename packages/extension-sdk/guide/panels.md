# Panels: drawn by BuildDog's windows, owned by the worker

A panel is a tab in a workspace's pane. Make it a **surface panel**: the
extension's worker owns it as data, and every BuildDog client that reaches the
machine draws it with BuildDog's own controls. That is the desktop window, a
desktop window paired with the machine, and a browser tab. No code of the
extension runs in any of them.

- The worker writes the panel's **layout** once, from the components of
  BuildDog's catalogue (the `components` topic).
- It keeps the panel's **shared model** for each workspace: the data that every
  viewer of the panel in that workspace sees.
- Each viewer has a **view** of its own, under `/view`: which drawer is open,
  what it has typed, which row it chose.
- A press, a tick or a move is a named **action**. It reaches a handler in the
  worker, which answers it: applied, or refused with a sentence that the viewer
  shows.

A door can be a surface too, drawn full window (a surface door, below). A
panel that draws its own page in a frame (`"ui": "html"`) is the other kind,
at the end of this topic.

## The manifest

A surface panel has `"ui": "surface"` and no `entry`. The worker that defines
it is `main`, so the tier is `worker`:

```json
{
  "$schema": "../node_modules/@builddog/extension-sdk/extension.schema.json",
  "manifestVersion": 1,
  "id": "reading",
  "version": "0.1.0",
  "engines": { "studio": ">=0.13.0" },
  "tier": "worker",
  "name": "Reading list",
  "description": "Links to read, shared by everyone who opens the panel.",
  "permissions": ["storage:own"],
  "main": "src/main.ts",
  "contributes": {
    "panels": [{ "id": "reading", "title": "Reading", "icon": "notes", "ui": "surface" }]
  }
}
```

`engines.studio` must cover the fields that you use; `npm run validate` says
which version it needs. `storage:own` is only for keeping the list between
runs, with `getModuleStorage`.

## The whole worker

This is a complete extension: a reading list that every viewer of a workspace
shares. Each viewer types a title and an address of its own, adds the entry,
ticks it as read, opens its link, or removes it.

```ts
import {
  action,
  bind,
  Button,
  call,
  Checkbox,
  definePanel,
  each,
  EmptyState,
  IconButton,
  Input,
  Link,
  Row,
  Stack,
  Text,
} from '@builddog/extension-sdk/surfaces'
import { getModuleStorage, type MainHost } from '@builddog/extension-sdk'

type Entry = { id: string; title: string; url: string; read: boolean }
type Reading = { entries: Entry[]; count: number; unread: number }

const ADDRESS = '^https?://\\S+$'

const layout = Stack({
  gap: 'md',
  children: [
    Text({
      muted: true,
      text: call('pluralize', {
        value: bind('/unread'),
        zero: 'Nothing left to read',
        one: 'One left to read',
        other: call('formatString', { value: '${/unread} left to read' }),
      }),
    }),
    EmptyState({
      title: 'Nothing on the list yet',
      icon: 'notes',
      visible: call('equals', { a: bind('/count'), b: 0 }),
    }),
    Stack({
      gap: 'xs',
      children: each(
        '/entries',
        'id',
        Row({
          gap: 'sm',
          align: 'center',
          children: [
            Checkbox({
              label: bind('title'),
              checked: bind('read'),
              onChange: action('entry.read', { context: { id: bind('id') } }),
            }),
            Link({ text: 'Open', href: bind('url') }),
            IconButton({
              icon: 'delete',
              label: call('formatString', { value: 'Remove ${title}' }),
              onPress: action('entry.remove', { context: { id: bind('id') } }),
            }),
          ],
        }),
      ),
    }),
    Row({
      gap: 'sm',
      children: [
        Input({ label: 'Title', value: bind('/view/title') }),
        Input({
          label: 'Address',
          placeholder: 'https://',
          value: bind('/view/url'),
          checks: [
            {
              condition: call('regex', { value: bind('/view/url'), pattern: ADDRESS }),
              message: 'An address starts with https:// or http://.',
            },
          ],
        }),
        Button({
          text: 'Add',
          checks: [{ condition: call('required', { value: bind('/view/title') }), message: 'Give it a title.' }],
          onPress: action('entry.add', { context: { title: bind('/view/title'), url: bind('/view/url') } }),
        }),
      ],
    }),
  ],
})

/** The counts that the layout shows, worked out again after each change. */
function counted(entries: Entry[]): Reading {
  return { entries, count: entries.length, unread: entries.filter((entry) => !entry.read).length }
}

export function activate(studio: MainHost): void {
  // A BuildDog that cannot serve a surface panel throws at registerPanels, so the worker asks first.
  if (!studio.supports('surface-panels')) return
  const storage = getModuleStorage(studio)
  const keyOf = (workspaceId: string | null) => `reading.${workspaceId ?? 'none'}`
  let made = 0

  const reading = definePanel<Reading>({
    id: 'reading',
    layout,
    // Read when the first viewer of a workspace opens the panel. A failed read
    // throws rather than start an empty list, which the next save would keep.
    async load(workspaceId) {
      const stored = await storage.get({ key: keyOf(workspaceId) })
      if (!stored.ok) throw new Error(stored.message)
      return stored.found ? counted((stored.value as Reading).entries) : counted([])
    },
    actions: {
      'entry.add': async ({ context, model, view, workspaceId, edit }) => {
        const title = String(context.title ?? '').trim()
        const url = String(context.url ?? '').trim()
        if (!title) return edit.refuse('Give it a title.')
        if (!new RegExp(ADDRESS, 'u').test(url)) return edit.refuse('An address starts with https:// or http://.')
        if (model.read().entries.some((entry) => entry.url === url))
          return edit.refuse('That address is on the list already.')
        const id = `e${Date.now().toString(36)}${(made += 1)}`
        model.replace(counted([...model.read().entries, { id, title, url, read: false }]))
        // Empty this viewer's boxes for the next entry. The worker never held what was typed.
        view.remove('/view/title')
        view.remove('/view/url')
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      'entry.read': async ({ context, model, workspaceId }) => {
        const read = context.$event === true
        model.replace(
          counted(model.read().entries.map((entry) => (entry.id === context.id ? { ...entry, read } : entry))),
        )
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
      'entry.remove': async ({ context, model, workspaceId }) => {
        model.replace(counted(model.read().entries.filter((entry) => entry.id !== context.id)))
        await storage.set({ key: keyOf(workspaceId), value: model.read() })
      },
    },
  })

  studio.registerPanels([reading])
}
```

What each piece does:

- **The builders** (`Stack`, `Checkbox`, `Input` and the rest) come from
  `@builddog/extension-sdk/surfaces`, one for each component of the catalogue,
  typed from it. A prop takes a value as itself (`'Add'`), read from the data
  (`bind('/view/title')`), or worked out in the viewer (`call('equals', …)`).
- **`bind(path)`** reads the data at a JSON Pointer. A path with a leading `/`
  starts at the root. A path without one is relative to the item of the list
  that the component is drawn in: `bind('title')` is this entry's title.
- **`call('formatString', { value })`** puts data into a text: each
  `${path}` in it is read as `bind` reads a path, so `${title}` inside a list's
  item is that item's title. Name each row's controls this way ("Remove
  Notes on surfaces"), so that a screen reader and a test can tell them apart.
- **`each(path, key, item)`** draws `item` once for each entry of the list at
  `path`. `key` is a path, relative to the item, whose value (a text or a
  number) names it. It is required: an item keeps its own state when the list
  is reordered, and two items with the same key, or one with none, are left
  out with a warning.
- **`action(name, { context })`** is a press for the worker. The context is
  worked out against the data where it was pressed, so `{ id: bind('id') }`
  sends the id of the row that was pressed. What a control reports itself (the
  tick of a Checkbox, a board's move, a table's sort) arrives as
  `context.$event`.
- **`checks`** on a Button, an IconButton or a MenuItem disable it while a check
  fails, and the first failing message is its tooltip. On an Input, a Textarea
  or a DateTimeInput a failing check marks it as invalid. A check is only for
  the person's sake: the handler checks again, since the worker trusts nothing
  that a client sends.
- **`definePanel`** checks the layout against the catalogue when it runs, and
  throws a `SurfaceLayoutError` that names the component when something is
  wrong: a prop that it does not take, a child that it cannot hold, an action
  with no handler, a relative path outside a list.
- **`studio.registerPanels([panel])`** hands BuildDog the panels. Each must be
  declared in extension.json with `"ui": "surface"`. Ask
  `studio.supports('surface-panels')` first, before anything else in
  `activate`. A BuildDog with surface-panels always has storage, so a panel's
  worker need not ask. Ask `supports('storage')` only in a worker that must
  also run where storage is missing.

The worker loads as written, with its types stripped, and BuildDog does not
compile JSX in it, so write the layout with the builders. The same builders
work as JSX (with `jsxImportSource` set to `@builddog/extension-sdk/surfaces`)
only in a worker that you bundle yourself.

Write the model's type with `type`, not `interface`: `definePanel<M>` needs a
type that is JSON through and through, and an interface does not say so.

## The shared model

The shared model belongs to one panel in one workspace. Every viewer of the
panel in that workspace sees it.

- **`load(workspaceId)`** reads it when the first viewer of the workspace opens
  the panel. Without a `load`, a model starts as `{}`. A panel opened in no
  workspace has the workspace `null`. When `load` throws, the panel does not
  open for that viewer, and the next viewer that opens it loads it again.
- **In a handler**, `model` is that workspace's model, already loaded:
  `read()` or `read(path)`, `write(path, value)`, `remove(path)`,
  `replace(model)` and `update((draft) => { … })`.
- **Anywhere else** in the worker (a timer, one of BuildDog's events, an MCP
  tool), take it with `panel.model(workspaceId)` and await `ready()` before
  you write. A panel with a `load` refuses a write until the model has
  loaded, since the load would overwrite it.
- **What goes out.** Changes go to every viewer of the workspace at most once
  every 50 milliseconds, as the smallest updates: an object key by key, a list
  of the same length item by item, and a list whose length changed whole. So
  keep lists short, and make many changes in one `update` or `replace`.
- **What a model may hold.** JSON only, with no `null` (a `null` would remove
  the key on its way to a viewer, so `write(path, null)` throws: use
  `remove(path)`), and never the key `view`, which is each viewer's own.
- A model stays in the worker's memory for as long as the worker runs.
  `panel.forget(workspaceId)` drops the model of a workspace that nobody
  views, such as one that was removed. Keep what must outlive the worker in
  storage, as the example does: the global store (`getModuleStorage` with no
  `workspaceRoot`), under a key that names the workspace
  (`reading.<workspaceId>`). A handler knows the workspace's id, which fits a
  storage key as it is. The store for each workspace (`workspaceRoot`) is
  keyed by the workspace's folder, for code that holds the folder.

## Each viewer's view

Each viewer has its own data under `/view`. Two people on one board see the
same cards and keep their own drawers, drafts and selections.

- **The viewer writes its own view** with a two-way binding or with `set`,
  `toggle` and `clear`. When a value control's value prop is bound (an
  Input's `value`, a Checkbox's `checked`, a Select's `value`), what the
  person types or picks is written at once into that viewer's copy of the
  data, and nothing is sent. The worker reads the value from the context of
  the next action that names it, as `entry.add` reads `/view/title`.
- **The worker writes a viewer's view** with the `view` that a handler is
  handed (it keeps working after the handler returns), with
  `panel.view(viewerId)` for one viewer (`panel.viewers()` lists them), or with
  `panel.views(workspaceId)` for every viewer of a workspace. Each takes
  `write('/view/…', value)` and `remove('/view/…')`.
- **`view(opening)`** in the definition makes a viewer's view when it opens
  the panel. `opening` holds `workspaceId`, `invoker` and `args`, the JSON
  that `studio.openPanel` or an agent's `extension.open` handed the panel.
  Without it, a view starts as `{}`. Opening a panel that a viewer already
  shows with new `args` makes its view again.
- **`opening.agentId`** is the agent whose chat was in front when the viewer
  opened the panel, since a workspace can hold several. With `workspaceId` it
  names that chat for the services that read one. It does not change while the
  panel stays open, so offer a choice of chat in the panel where that matters.
  It is absent when no chat was in front, and from an app that is too old to
  say. `panel.viewers()` and `leave` give it too.
- **`leave(viewer)`** in the definition is called when a viewer goes: it closed
  the panel, or its connection ended. `viewer` holds the `id`, `workspaceId`
  and `invoker` that `panel.viewers()` listed. Stop there what the worker does
  only while someone looks, such as a subscription for that workspace, once
  `panel.viewers(viewer.workspaceId)` is empty. A viewer whose connection comes
  back opens the panel again under a new id, so `view` runs again for it.
- **Keep drafts in paths that the worker does not write.** A write of the
  worker's replaces what the viewer had at that path, what the person typed
  included. The viewer keeps its own value at every other path, through every
  update and a dropped connection. To empty a box after an action, remove its
  path (`view.remove('/view/title')`): a value control whose path holds
  nothing shows its `defaultValue`, or else nothing.
- A view is at most 32 KiB. Keep ids in it, not copies of the model.

### A control bound to shared data

A value control may be bound to the shared model too, as the Checkbox is
bound to its entry's `read`. Ticking it writes the viewer's copy at once and
runs the action, whose `context.$event` is the new value. The worker writes
the value into the shared model, and every viewer sees it.

The viewer's own write stays until the worker writes that path. So when the
handler refuses such an action, or applies it without changing the value, the
viewer goes on showing what the person chose. So refuse a change of a bound
value only when its item is gone from the list. The list's update that took
the item away replaced the viewer's own write with what the worker holds, so
the refusal leaves nothing wrong on screen. When a change can be refused for
other reasons, leave the value unbound, show it with words or a Badge, and
change it with a Button or a MenuItem.

## Actions and refusals

Every action is numbered, and the worker answers every one. A handler is
handed:

| Field | What it is |
| --- | --- |
| `name` | The action's name |
| `context` | Its context, worked out against the viewer's data where it was pressed. What a control reports is `$event` |
| `source` | The id of the component that sent it |
| `revision` | The revision of the shared model that the viewer had drawn |
| `workspaceId` | The workspace of the viewer, or null |
| `viewer` | `{ id, invoker }`: the viewer, its client (`owner` for every client that holds the person's own grant, a browser tab included) and what the client was granted |
| `model` | The shared model of that workspace |
| `view` | The viewer's own data |
| `edit` | The answer: `apply()`, or `refuse(sentence)` |

Returning from the handler applies the action, and so does `edit.apply()`.
`edit.refuse('A sentence for the person.')` refuses it: the viewer shows the
sentence where the panel is, and a change that it drew ahead of the worker
(a card that it moved) goes back.

BuildDog refuses an action by itself, with a sentence, before or around your
handler:

| When | The sentence |
| --- | --- |
| The viewer may only look: a device paired to read the chats, without `extension:operate`, sent an action from `actions` | "Laptop may look at this panel but not change it." (with the device's name) |
| The panel has no handler for the action | "This panel cannot do that." |
| The handler throws, or its promise rejects | "The extension could not do this." |
| The handler takes longer than 30 seconds | "The extension took too long to do this." |
| The action could not be read | "BuildDog could not read this change." |

A viewer's actions are handled one after another, in the order that they were
made. Past 30 seconds the viewer's next action is handled, and an `apply` or a
`refuse` that comes later does nothing. Hand slow work to a promise that the
handler does not await, and write its result to the model when it is done.

A handler runs as the viewer who acted: what it calls is checked against what
that client holds, as well as against the extension's approval.

### Actions that change only the viewer's own view

Some actions change nothing that another viewer sees: which tab a viewer
shows, what it filters by, which page of a long list it reads. Put their
handlers in `viewActions` instead of `actions`, and a viewer that may only look
can run them too:

```ts
const board = definePanel({
  id: 'board',
  layout,
  actions: { 'task.move': moveTask },
  viewActions: {
    'filter.set': ({ context, model, view }) => {
      const lanes = model.read('/lanes') as Array<{ id: string }>
      view.write('/view/lane', lanes.some((lane) => lane.id === context.lane) ? context.lane! : 'all')
    },
  },
})
```

A view action's `model` can be read and not written. While a view action runs
for a viewer that may only look, the panel refuses every write to the shared
model of that workspace, wherever in the worker it comes from, since the
worker cannot tell which of its writes the action set off. So keep a view
action short, and leave shared changes to `actions`. What the handler calls in
BuildDog is checked against what the viewer holds, as for any action, so a
call that needs `extension:operate`, such as `storage.set`, is refused. A
name is in `actions` or in `viewActions`, never in both.

### What runs in the viewer, without an action

These run in the viewer and send nothing. They change something, so they are
allowed only as what a press does (`onPress`, `onSelect`, a change prop), never
in a prop that is drawn:

| Call | What it does |
| --- | --- |
| `set('/view/tab', 'done')` | Writes a value into the viewer's own data |
| `toggle('/view/drawer')` | Flips a boolean there; a missing one becomes true |
| `clear('/view/selected')` | Removes a value there |
| `call('openUrl', { url })` | Opens an `https:`, `http:` or `mailto:` address in the person's browser |
| `call('openChat', { id, workspaceId })` | Brings a chat to the front, by its agent id: a chat of `workspaceId`, or of the panel's workspace when it is left out |
| `call('openChat', { id, item })` | The same, at a step, a message, a turn or a sub-agent of the chat, by the id that the activity service gives it |
| `call('quoteInChat', { id, workspaceId, text })` | Puts `text` as a quote in the chat's message box, for the person to add to and send |
| `call('openFile', { path, line, column, workspaceId })` | Brings a file to the front, by its path in `workspaceId`, or in the panel's workspace when it is left out, at a line and a column |

`openUrl`, `openChat`, `quoteInChat` and `openFile` need the person's press on
a Button, an IconButton, a ListItem, a Link or a MenuItem. An edit, a close, a move or a
selection never opens anything. A Link with an `href` and no `onPress` opens
its address when it is pressed.

`openChat` brings the chat to the front in the window where the person
pressed, whichever machine runs your extension. When that window does not hold
the chat, nothing moves, and the panel says so in a sentence where it is drawn.
A press that names another `workspaceId` of the machine opens that chat or that
file in the window, as a door's press does. On the phone a chat opens in the
phone's own chat screen. A file does not open there, and the phone says that
files open on the desktop.

A panel beside a chat usually names the chat that is already in front. The
chat then only scrolls to the `item`, or takes the quote, and the panel stays
as it is. The `conversations` topic says what each kind of `item` goes to, and
how long a quoted text may be.

## Drawers, dialogs and the chosen item

A Dialog's and a Drawer's `open` is bound to a path under `/view`, and so is a
Menu's when it has one. The component writes that path itself as the person
opens and closes it, so its `onClose` (a Menu's `onOpenChange`) is an action
for the worker or is left out, and never `set` or another call. An overlay
with a bound `open` is never drawn for each item of a list, where every item
would share the path. So keep one drawer outside the list, and the chosen
item under `/view`:

```ts
const chosen = call('equals', { a: bind('id'), b: bind('/view/selected') })

const layout = Stack({
  children: [
    List({
      label: 'Entries',
      children: each(
        '/entries',
        'id',
        ListItem({
          title: bind('title'),
          current: chosen,
          onPress: action('entry.open', { context: { id: bind('id') } }),
        }),
      ),
    }),
    // One drawer. It reads the shared model, so a change that someone else makes shows in it at once.
    Drawer({
      title: 'Entry',
      open: bind('/view/drawer'),
      children: each('/entries', 'id', Text({ text: bind('url'), visible: chosen })),
    }),
  ],
})
```

The handler of `entry.open` writes `/view/selected` and then `/view/drawer`
as `true`. A closed overlay is still checked, so a required prop of it must
still find a value: give a closed drawer a literal `title`, or start the view
with one. `check` and the headless viewer say so in a sentence when they see a
closed overlay drawn as a placeholder.

## Moves on a board

A `Board` holds `Lane`s, and a `Lane` holds `BoardCard`s. Draw both from the
data with `each`, keyed by your own ids. A Lane names your lane with `laneId`
and a BoardCard names your card with `cardId`, since `id` is the component's
own:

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
      emptyText: 'Nothing here',
      children: each('cards', 'key', BoardCard({ cardId: bind('key'), title: bind('title'), draggable: true })),
    }),
  ),
})
```

The person drags a card, or moves it with Option and an arrow key (Alt off
macOS), or picks "Move to" in its context menu. The viewer draws the move at
once and keeps it drawn until the worker answers, and a late update of the
model cannot undo it. The worker hears one action, with the move as
`context.$event`: `{ cardId, fromLaneId, toLaneId, index, beforeCardId }`.

Place the card in front of the card whose key is `beforeCardId`, or at the
end of the lane when it is null. Do not place it by `index`, which is where it
was drawn and differs from its place in the data when cards are hidden. Find
the card by its key in whichever lane holds it, not in `fromLaneId`, which is
where the person saw it:

```ts
'task.move': ({ context, model, edit }) => {
  const move = context.$event as { cardId: string; toLaneId: string; beforeCardId: string | null }
  const lanes = model.read().lanes
  if (!lanes.some((lane) => lane.key === move.toLaneId) || !lanes.some((lane) => lane.cards.some((card) => card.key === move.cardId)))
    return edit.refuse('That task or its lane is gone.')
  model.update((draft) => {
    const from = draft.lanes.find((lane) => lane.cards.some((card) => card.key === move.cardId))!
    const [card] = from.cards.splice(from.cards.findIndex((each) => each.key === move.cardId), 1)
    const to = draft.lanes.find((lane) => lane.key === move.toLaneId)!.cards
    const before = to.findIndex((each) => each.key === move.beforeCardId)
    to.splice(before < 0 ? to.length : before, 0, card!)
  })
}
```

A refused move goes back to where it was. A lane whose list you cap (the
newest hundred, say) states its real count by binding `count`, and a move
adds to and takes from the two lanes' counts while it is drawn ahead. The
`surface-panel` template is a whole board: lanes, a drawer for the chosen
card, a dialog that confirms a delete, and a context menu on each card. The
`panel` template is a smaller surface panel: a list of notes for each
workspace, and a box for the note that each viewer writes.

## Limits, and what happens at them

| Limit | What happens past it |
| --- | --- |
| A shared model of 448 KiB measured, 40,000 objects and lists, 100 deep | The write throws, and in a handler the action is refused |
| A view of 32 KiB | The write throws, and a write for several viewers writes none |
| A layout of 5,000 components, 64 deep | `definePanel` and `setLayout` throw |
| A path of 1,024 characters and 32 segments | The layout throws, or the viewer refuses the message |
| An action's context, sent up: 64 KiB of JSON | The viewer refuses to send it. Send ids, never documents |
| `args` of an open: 8 KiB of JSON, 32 deep | `openPanel` is refused with `invalid_params` |
| 64 viewers of one panel, over every window and workspace | The next viewer is told in a sentence that it cannot open the panel now |
| A handler's 30 seconds | The action is refused, as above |
| 500,000 steps of work to draw the panel or run an action in a viewer | The view is refused with a sentence, and the last one stays |
| A `regex` pattern: 256 characters, no groups and no `\|`, tested against 2,000 characters | The layout throws |
| A list that grows without bound | Nothing stops it but the model's size: cap it yourself, and give the lane or the list its real count |

The worker sends changes at most once every 50 milliseconds for each panel and
workspace, and takes care of how many messages a change needs. When the worker
stops, each viewer is told in a sentence. When it starts again, each viewer
subscribes again and is sent a fresh copy of the model, and it keeps what the
person typed under `/view`.

## Testing with the headless viewer

`openSurface` from `@builddog/extension-sdk/testing` opens the panel in a
headless viewer. It runs BuildDog's own surface reader, as BuildDog's windows
do, and acts on the panel as the person would. Activate the worker against the
fake main host, then open as many viewers as you like:

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFakeMainHost, openSurface } from '@builddog/extension-sdk/testing'

import { activate } from '../extension/src/main'
import { manifest } from './manifest'

test('an entry added in one viewer shows in the other, and is kept', async () => {
  const fake = createFakeMainHost({ manifest })
  activate(fake.host)
  const one = await openSurface(fake, { panelId: 'reading' })
  const two = await openSurface(fake, { panelId: 'reading' })
  await one.type({ label: 'Title' }, 'Notes on surfaces')
  await one.type({ label: 'Address' }, 'https://example.com/surfaces')
  await one.press({ role: 'button', text: 'Add' })
  await two.settled()
  assert.ok(two.find({ type: 'Checkbox', label: 'Notes on surfaces' }))
  assert.equal(one.valueOf({ label: 'Title' }), '', 'the box is empty for the next entry')
  assert.equal(two.read('/view/title'), undefined, 'the other viewer typed nothing')

  await two.toggle({ label: 'Notes on surfaces' })
  await one.settled()
  assert.equal(one.read('/unread'), 0)
  const stored = fake.services.storage.peek('reading.ws-app') as { entries: unknown[] }
  assert.equal(stored.entries.length, 1)
  for (const view of [one, two]) assert.deepEqual(view.errors, [])
  await one.close()
  await two.close()
})

test('a second entry with the same address is refused in words', async () => {
  const fake = createFakeMainHost({ manifest })
  activate(fake.host)
  const view = await openSurface(fake, { panelId: 'reading' })
  for (const title of ['First', 'Second']) {
    await view.type({ label: 'Title' }, title)
    await view.type({ label: 'Address' }, 'https://example.com/a')
    await view.press({ role: 'button', text: 'Add' })
  }
  assert.deepEqual(
    view.refusals.map((each) => each.sentence),
    ['That address is on the list already.'],
  )
  await view.close()
})

test('a device that may only look is refused', async () => {
  const fake = createFakeMainHost({ manifest })
  activate(fake.host)
  const laptop = await openSurface(fake, {
    panelId: 'reading',
    invoker: { clientId: 'laptop-1', deviceName: 'Laptop', grants: ['extension:read'] },
  })
  await laptop.type({ label: 'Title' }, 'Mine')
  await laptop.type({ label: 'Address' }, 'https://example.com/b')
  await laptop.press({ role: 'button', text: 'Add' })
  assert.deepEqual(
    laptop.refusals.map((each) => each.sentence),
    ['Laptop may look at this panel but not change it.'],
  )
  await laptop.close()
})
```

`test/manifest.ts`, which every template has, reads extension.json and
validates it for the fake host. What the viewer offers:

- **To act:** `press`, `type` (with `{ replace, submit }`), `submit`,
  `toggle`, `select`, `slide`, `setDateTime`, `saveSecret` (a SecretField),
  `pick` (an AgentPicker), `move`
  (a card, with `{ toLaneId, index }`), `choose` (an item of a menu, by its
  label), `dismiss` and `confirm` (an overlay), `sort`, `selectRows`,
  `activateRow`, `loadMore`, `expand`, `collapse`, `selectItem` and
  `activateItem`.
- **To read:** `find` and `findAll` (by `type`, `role`, `text` or `label`),
  `valueOf`, `rowsOf`, `expandedOf`, `tree()`, and `read(path)`, the viewer's
  copy of the data with its `/view`.

A target is what `find` answered, or a query: `{ type, role, text, label,
testId }`, each matched exactly or by a RegExp, and every field given must
match. `text` is the text that an element draws (a Text's, a Button's, a
Heading's, with its children's). `label` is a control's `label`, even a
hidden one, or else its `title` (a card's, a list item's, an empty state's).
`find` answers the first match as `{ type, key, props, text }`, or `null`;
`findAll` answers every match. An act throws with a sentence when nothing
matches, or when the control is disabled (a failing check disables a Button),
so `assert.equal(view.find({ role: 'button', text: 'Add' })?.props.disabled,
true)` checks a disabled button. To test the handler's own refusal behind
such a check, send the action another way that the layout offers, such as the
Input's `onSubmit` with `type(target, text, { submit: true })`. The acts take the target first:
`type(target, text, { replace?, submit? })` types into an Input (`submit`
then presses Enter, which runs its `onSubmit`), `submit(target)` presses
Enter alone, `toggle(target)` flips a Checkbox or a Switch, `select(target,
value)`, `slide(target, value)`, `move(card, { toLaneId, index })` and
`choose(menu, itemLabel)`. `valueOf(target)` is a control's value as drawn.
- **What happened:** `refusals` (each `{ edit, sentence }`), `errors` (what the
  reader refused, which a test expects to be empty), `warnings`, `openedUrls`,
  `openedChats`, `openedFiles`, `pendingEdits`, `received`, `sent` and
  `revision`.
- **Timing:** `settled()`, `hold()` and `release()` (a slow connection: a move
  is drawn while what the worker sent is held, and a refused move goes back
  on `release`), `open(args)` (opened again) and `close()`.

Every action waits until the worker has answered it, so a test reads the
result at once. Another viewer needs `settled()` before it reads what came
down. A press that a test makes counts as the person's, so `openUrl`,
`openChat`, `quoteInChat` and `openFile` run and are recorded, in `openedUrls`,
`openedChats`, `chatQuotes` and `openedFiles`. A quote that is too long is in
`errors` instead. `openSurface` also takes the
panel itself (what `definePanel` answers) instead of the fake host, and
`workspaceId`, `args`, `invoker`, `locale` and `timeZone`. Without a
`workspaceId`, it opens the panel in the fake host's first workspace, `ws-app`.

A viewer's action runs as its `invoker`, as BuildDog runs it, and so does the
work that the action sets going, such as a timer. A call into BuildDog that
needs something that the invoker does not hold is refused. A call from that
work after the action has answered is refused too: it rejects with an error
whose `code` is `invocation_ended`, as it does in BuildDog. Work that no action
set going, such as what `activate` starts, runs as the person at the machine.

`createFakeMainHost` takes `manifest` and, among others, `workspaces` (each
`{ id, name, folderPath, mode: 'standard' }`; the default is `ws-app` alone)
and `storage`, what the store holds when the worker starts:
`{ global: { key: value } }`. Its `services.storage.peek(key)` reads the
global store back, and `undeclared` lists what the worker used without
declaring it, which a test expects to be empty.

### Check scenarios

`npm run check` opens each surface panel in the headless viewer, on a worker
activated afresh, and prints what it drew: a layout that the catalogue refuses,
a model over its limits or a message that the reader refuses fails the check.
To open it in more than one state, put a scenarios file beside the worker,
named for the panel (`src/reading.check.ts` for the panel `reading` when the
worker is `src/main.ts`):

```ts
import { defineSurfaceCheck } from '@builddog/extension-sdk/testing'

export default defineSurfaceCheck({
  empty: {},
  'with two entries': {
    storage: {
      global: {
        'reading.ws-app': {
          entries: [
            { id: 'a', title: 'First', url: 'https://example.com/a', read: false },
            { id: 'b', title: 'Second', url: 'https://example.com/b', read: true },
          ],
          count: 2,
          unread: 1,
        },
      },
    },
  },
})
```

A scenario takes what the fake host takes (`workspaces`, `storage`,
`appState`, `chatRuntimes`) and what the viewer takes (`workspaceId`, `args`,
`invoker`, `locale`, `timeZone`). The fake host's workspace is `ws-app`.

A `*.check.ts` file sits beside the worker, so it is packed and signed with
the extension like every other file in the folder. BuildDog never loads it:
only `check` reads it.

## Writing it with BuildDog running

`npm run dev` registers `extension/` as a development folder and keeps
running (the `start` and `dev-loop` topics). It loads at once, with nobody
asked, and each save restarts the worker on the new code, and every open viewer of
the panel, in every window and browser tab, is sent a fresh copy of the model
and the new layout. What the person typed under `/view` stays. Lines that the
worker prints arrive as `[worker]` lines, at their file and line.

To see the panel, open it from the + menu of a workspace's pane, or run
`npx --no-install builddog-extension open local.reading --panel reading` (a
development folder's key is `local.<id>`). With
`--check`, `npm run dev` runs `check` after each save and prints what each
scenario drew.

To see the panel yourself, as it runs on BuildDog with its real worker and
data, call BuildDog's tool `extension.dev.panel` (`path` or `moduleId`, and
`panel`). It opens the panel in a headless viewer on the machine that runs
the worker, so it works on any server, with no window. It can act on the
panel as the person would, in `steps` (`press`, `type`, `toggle`, `select`,
`choose`, `move`, `submit`, `dismiss` and `confirm`, each on a `target` found
by `type`, `role`, `text`, `label` or `testId`), and it answers an outline of
what is drawn, the sentences of the actions that the panel refused, and what
the reader warned of. A shot (`--shot`, `shot`) pictures only a frame of the
frame kind.

## A surface door

A door is a page of its own that fills the window. Make it a surface too:
give it `"ui": "surface"` and no `entry`, and define it in the worker exactly
as a panel is defined, with `definePanel`, under the door's id. Hand it to
`studio.registerPanels` with the panels. BuildDog draws it full window, with
the same controls, in the desktop window, a paired window, a browser tab and
natively on the phone, and its `railIcon` stands on the app rail as a frame
door's does. No panel of the extension may share the door's id.

```json
"doors": [{ "id": "tasks", "title": "My tasks", "ui": "surface", "railIcon": "assets/tasks.svg", "sidebar": true }]
```

Every client shows one door for each extension, merged from every machine
that the client reaches and that has the extension. The door's `merge` says
which lists of its data are joined and which values are added up, and a door
without one lets the person choose a machine in its sidebar. The `surfaces`
topic says how a client merges a door, and what that asks of its layout.

A door is in no workspace. Every window and phone that opens it on one machine
shares that machine's model, whose `workspaceId` is `null`: `load(null)`,
`panel.model(null)`. So a
door's `openChat`, `quoteInChat` and `openFile` name the workspace: the chat that
`conversation.create` answered, for instance,
`call('openChat', { id: bind('agentId'), workspaceId: bind('workspaceId') })`.
A press leaves the door and opens the chat or the file in that workspace, in
the window where the person pressed, as a chat opened from the sidebar opens.
On the phone the chat opens in the phone's own chat screen, and a file does
not open. A press in a door that names no workspace opens nothing, and the door
says so. A link opens in the person's browser after they agree, as it does in
a panel.

### Its list in the sidebar

A door with `"sidebar": true` lists its navigation in the sidebar while it is
open, where the chats are listed. A surface door keeps that list in its shared
model at `/nav`, in the shape that a frame door hands to `studio.nav.set`:
`{ items, create? }`, each row
`{ id, label, detail?, progress?, section?, menu? }`. The
window and the phone check it as they check a frame's list. A list that they
refuse is not drawn, and the headless viewer reports why in `errors`.

What the person does with the list reaches the worker as actions with the
names and the payloads that a frame door hears:

| The person | The action | Its context |
| --- | --- | --- |
| Presses a row | `nav.select` | `{ id }` |
| Presses the `create` row | `nav.create` | `{}` |
| Chooses an item of a row's menu | `nav.menu` | `{ id, action }` |

A press on a row selects it at once in that viewer, at
`/view/nav/selected`, before the worker hears it. So a layout bound to that
path follows by itself, and a door that does not handle `nav.select` still
selects the row. Until a viewer presses a row, the list's own `selected` (when
the model gives one) is the row that it shows as selected. Put `nav.select` in
`viewActions`, since choosing a row changes only that viewer's view, and a
viewer that may only look can choose one too. Put `nav.create` and `nav.menu`
in `actions`.

```ts
const tasks = definePanel<Tasks>({
  id: 'tasks',
  layout,
  load: async () => ({ nav: { items: await listNames(), create: { label: 'New list' } }, lists: await readLists() }),
  actions: {
    'nav.create': ({ model }) => model.update((draft) => void draft.nav.items.push({ id: newId(), label: 'Untitled' })),
    'nav.menu': ({ context, model }) => {
      if (context.action === 'delete') model.update((draft) => void (draft.nav.items = draft.nav.items.filter((row) => row.id !== context.id)))
    },
  },
  viewActions: {
    // Each viewer shows the list that it chose.
    'nav.select': ({ context, model, view }) => view.write('/view/tasks', model.read(`/lists/${context.id}`) ?? []),
  },
})
studio.registerPanels([tasks])
```

The phone shows the list first, full screen, and opens the door when a row is
pressed, with Back returning to the list.

In a test, `openSurface(fake, { panelId: 'tasks' })` opens a door in no
workspace. `nav()` reads the list as the sidebar draws it, and
`selectNavRow(id)`, `pressNavCreate()` and `chooseNavMenu(id, action)` act on
it as the person does. `npm run check` reads the list too, and fails on one
that BuildDog would not draw.

The `door` template is a surface door with its list in the sidebar. It lists
the open workspaces there, shows where the picked one lives, and keeps its
list right as workspaces are made, removed and changed, by hearing BuildDog's
`workspace.*` events (the `events` topic).

## The frame kind: `"ui": "html"`

A panel with `"ui": "html"` (the default when a panel has an `entry` and no
`ui`) draws its own page in a sandboxed frame, with code of the extension that
runs in the window. Settings sections and custom editors are drawn the same
way. This kind is drawn in the desktop window, in a desktop window paired with
the machine and in a browser tab. The phone does not show it. A door with an
`entry` is a frame too, and it is drawn in the same places and on the phone as
well. A client cannot merge a frame door's page across machines, so a frame
door is one door for each machine. A frame door whose worker sets its list
(`"sidebarFromWorker": true`) is one door whose sidebar joins every machine's
rows, and choosing a row draws that machine's page (the `api-renderer` topic,
"One door across machines").

Choose it only when the panel must own its pixels:

- a custom editor for a file type, which BuildDog opens in the file's tab;
- a drawing that no component of the catalogue can make, such as a canvas or
  a chart of your own;
- a tool that is about this desktop alone.

Anything that the phone should show too is a surface panel. The frame's API is in the `api-renderer` topic, and drawing
in it is in the `styling` topic. The `blank` and `chat-companion` templates
each draw a panel in a frame, and the `editor` template draws a custom editor
in one. Start every other panel from `surface-panel` or `panel`, which are
both surface panels.
