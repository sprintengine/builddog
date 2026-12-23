# A frame's `studio`: the frame kind

This topic is about frames: a panel with `"ui": "html"`, a door, a settings
section and a custom editor. A frame runs the extension's code in a window
of BuildDog. A desktop window draws the frames of its own machine's
extensions, and a pane that shows a chat on a paired machine draws that
machine's html panels. A browser tab draws the frames of the machine that it
is connected to. The phone draws doors, from the desktop that it is paired
with, and no other frame. A panel that the phone should draw too is a surface
panel, which runs no code in any window (the `panels` topic). Choose a frame
only for what must own its pixels, such as a custom editor or a whiteboard.

Each frame in extension.json names an `entry`: a module exporting `mount`
(`.ts`, `.tsx`, `.js`, … loaded as written, with the files it imports by
relative paths; the `rules` topic). BuildDog draws the surface in a sandboxed
frame of its own, loads the entry there and calls `mount` with the frame's
root element and a `studio` object.

```ts
import type { ExtensionMount } from '@builddog/extension-sdk'

export const mount: ExtensionMount = async (root, studio) => {
  const workspaces = await studio.host.call('workspace.list', {})
  // draw into root …
  studio.ready()
  return () => {
    // … and undo it when the surface closes
  }
}
```

`mount` may be async. What it returns, if anything, is a cleanup function
BuildDog calls when the surface closes. Types: `ExtensionMount`,
`ExtensionMountContext`, `ExtensionFrameMethods` in
`@builddog/extension-sdk`.

## What the frame is

A frame belongs to the server that its extension is installed on, and talks
only to its own worker there. A desktop window draws the doors of its WSL and
SSH servers too, each from its own server (the `start` topic, "Where it runs,
and who draws it"), so a door that works with another machine is installed on
that machine's server.

The frame is its own document with an opaque origin: the extension's code
cannot reach BuildDog's window, has no Node, and has no network (its policy
refuses every connection, and it cannot open windows or submit forms). A
frame that tries to load another page in its place (`location.href`, a
refresh) is stopped by the desktop app, and closed by any client that sees it
load a second document. Images and fonts must be `data:` or `blob:` URLs. Script
you inject yourself as inline `<script>` text or an inline `on*=` handler
(`onclick="…"`) does not run: put the code in your modules and attach handlers
with `addEventListener`. A frame you make runs no script. Everything the
surface needs from BuildDog it asks for with `studio.host.call`, and BuildDog
checks every call twice: against the permissions the person approved for the
extension, and against what whoever opened the surface may do themselves. A frame sends at most 120 messages in any 10
seconds, each at most 64 KiB.

## `studio`

| Member | Notes |
| --- | --- |
| `surface` | `{ point, id, workspaceId?, args? }`: which contribution this is (`panels`, `doors`, `settingsSections` or `customEditors`, and its id in extension.json), and for a panel or a custom editor, the workspace it was opened in. A panel that the worker's `studio.openPanel` or an agent's `extension.open` opened has `args`, the JSON that it was opened with. It is frozen. It is absent when the person opened the panel, when the frame was drawn again later, and when the tab was restored after BuildDog started again: each open hands it over once. |
| `document` | A custom editor's file (below); absent in every other surface. |
| `nav` | A door's list in the sidebar, for a door whose extension.json says `"sidebar": true` (below); absent in every other surface. |
| `host.call(method, params, { signal }?)` | Ask BuildDog to do one thing (the table below). Resolves with the method's result; rejects with an `Error` whose `code` says why (`not_permitted`, `approval_required`, `unknown_method`, `invalid_params`, `rate_limited`, `too_large`, `unavailable`, `timeout`, `cancelled`, `action_failed`, `conflict`, `missing`) and `retryable`. |
| `host.has(method)` | Whether this BuildDog offers a method. |
| `methods<Contract>()` | The worker's declared methods (`registerMethods`): `.read(name, params)`, `.operate(name, params)`. Never throws: a refusal, the worker's or BuildDog's, is an answer. |
| `on('push', fn)` | The worker's events (`MainHost.emit`): `{ topic, payload? }`. Nothing is replayed: read the state again when an event says so. |
| `on('open', fn)` | A panel that is already open was opened again with a new argument: `{ args }`. `surface.args` is the new argument by then. One tab shows each panel, so a second open reaches the same frame rather than a new one. |
| `on('nav.select', fn)`, `on('nav.create', fn)`, `on('nav.menu', fn)` | A door with a sidebar: the person pressed a row (`{ id }`, which is selected now), the `create` row (`{}`), or an item of a row's right-click menu (`{ id, action }`). What the person did before the door listened, while it was still loading, is heard by its first listener. |
| `on('theme', fn)`, `theme` | The person's theme changed: `{ colorScheme }`. The CSS variables are already updated. |
| `on(event, fn)` for a BuildDog event | `workspace.created`, `.removed`, `.changed`, `agent.status.changed` and the window's `editor.typography.changed`: the first listener subscribes (`events.subscribe`), held to the extension's approval and to whoever opened the surface; a refusal goes to the frame's console. The `events` topic has the payloads. |
| `ready()` | Say the surface has drawn its content. BuildDog measures the time from opening to this call. Call it once, after the first meaningful paint. |

## Host methods

| Method | Params → result | Extension needs | The one who opened it needs |
| --- | --- | --- | --- |
| `workspace.list` | `{}` → workspaces | `workspace:read` | `workspace:read` |
| `workspace.get` | `{ workspaceId }` → workspace or null | `workspace:read` | `workspace:read` |
| `usage.query` | `{ query }` → as `getUsageService().query` | `usage:read` | `workspace:read` |
| `storage.get`, `.list` | `{ key \| prefix, workspaceId? }` | `storage:own` | `extension:read` |
| `storage.set`, `.delete` | `{ key, value?, workspaceId? }` | `storage:own` | `extension:operate` |
| `settings.get` | `{}` → the extension's Settings values, each declared one its stored value while it fits, else its default | `settings:own` | `extension:read` |
| `settings.set` | `{ key, value }` (`null` removes it); a declared setting is held to its declaration | `settings:own` | `settings:write` |
| `files.read` | `{ workspaceId, path, encoding? }` → `{ content, size, sha256 }` | `workspace-files:read` | `filesystem:read` |
| `files.stat`, `.search` | `{ workspaceId, path }`, `{ workspaceId, query, limit? }` | `workspace-files:read` | `filesystem:read` |
| `files.write` | `{ workspaceId, path, content, create?, encoding?, expectedSha256?, save? }` → `{ size, created, sha256, text? }` | `workspace-files:write` | `filesystem:write` |
| `notify` | a log row, as `MainHost.notify` | `notifications:show` | `extension:operate` |
| `worker.read`, `worker.operate` | what `methods()` sends | — | `extension:read`, `extension:operate` |
| `toast` | `{ tone, message, detail? }`, in the window that opened it | — | `extension:read` |
| `chat.draft` | `{ workspaceId, prompt, name? }`: a chat with the prompt drafted for the person to send | `chat:draft` | `conversation:create` |
| `chat.quote` | `{ workspaceId, id, text }` → `{ quoted }`: the text as a quote in the message box of the chat whose `agentId` is `id`, never sent. At most 8,000 characters. Only after the person's press in the surface (`not_permitted` otherwise) | — | `workspace:read` |
| `tabs.focus` | `{ workspaceId, kind: 'chat' \| 'file', id, line?, column?, item? }` → `{ focused, found? }`: a file's tab at a 1-based line and column, or a chat at an `item` in it (the `conversations` topic). Only after the person's press in the surface (`not_permitted` otherwise) | — | `workspace:read` |
| `doors.open` | `{ id }`: one of the extension's own doors | — | `extension:read` |
| `links.open` | `{ url }` → `{ opened }`: an `https:` or `http:` address, in the person's browser. Only after the person's press in the surface (`not_permitted` otherwise); any other address is `invalid_params`. BuildDog asks the person first, and `opened` is false when they said no | — | `extension:read` |
| `nav.set` | `{ items, selected?, create? }`: a door's list in the sidebar (`studio.nav.set`) | — | `extension:read` |
| `nav.select` | `{ id }`, a row's id or null: the selected row (`studio.nav.select`) | — | `extension:read` |

`files.*` reach only files inside a workspace's folder: a path is relative to
the folder, and a file is found by its real path, so a link out of the folder
is refused rather than followed, as is a file with a second name (a hard
link). Some tools hard-link the files they install (pnpm's store, some build
caches), so `files.read` refuses those too. Nothing is written under a `.git` folder. Up to 4 MiB: UTF-8
text, or with `encoding: 'base64'` the raw bytes in base64. `sha256` is of the
file's bytes; a `files.write` given `expectedSha256` writes only over a file
whose bytes still hash to it, and is refused `conflict` otherwise (one that is
gone too), so nothing changed meanwhile is written over unseen. A `files.write` with `create: true` over a
file that exists is refused `conflict` too. `save: { languageId? }` marks
UTF-8 text as the person's save, as a custom text editor's Save is (BuildDog
sends it for the editor): it meets the extensions' `editor.save.before` hooks
first, which may refuse it (`refused_by_extension`) or change it, and `text`
answers what was written when one did.
A project's files can run code (its scripts, its tools' settings), so the
approval of an extension holding `workspace-files:write` says it has full
access to the person's account.

## A door's list in the sidebar: `studio.nav`

A door fills the window, as Settings does. A door whose extension.json says
`"sidebar": true` also lists its own navigation in the sidebar at the
window's left, where the chats are listed, while it is open, the way Settings
lists its pages there. A row back to the chats heads the list. BuildDog hands
the sidebar to the door as soon as it opens, before its frame has loaded, and
shows the list that the door set last, which the window keeps while it is
open. The door then sets its list again.

```ts
import type { ExtensionDoorNavItem, ExtensionMount } from '@builddog/extension-sdk'

export const mount: ExtensionMount = async (root, studio) => {
  const boards = await studio.methods().read('boards.list', {})
  const rows = (list: Board[]): ExtensionDoorNavItem[] =>
    list.map((board) => ({
      id: board.id,
      label: board.name,
      menu: [
        { id: 'rename', label: 'Rename' },
        { id: 'delete', label: 'Delete', danger: true },
      ],
    }))
  await studio.nav!.set({ items: rows(boards), selected: boards[0]?.id ?? null, create: { label: 'New board' } })
  studio.on('nav.select', ({ id }) => show(id))
  studio.on('nav.create', () => createBoard())
  studio.on('nav.menu', ({ id, action }) => (action === 'delete' ? remove(id) : rename(id)))
  studio.ready()
}
```

- `nav.set({ items, selected?, create? })` replaces the whole list. Each row
  is `{ id, label, detail?, progress?, section?, menu? }`. `detail` is a
  second, quieter line. `progress` is `{ done, inReview?, inProgress?,
  remaining? }`, whole counts of the work behind the row, drawn as a bar with
  the share that is done, in place of `detail`. A row that counts nothing yet
  shows its `detail`. Rows that share a `section` are drawn together under its name, each
  section where its first row stands, and rows without one come first.
  `menu` is the row's right-click menu, of `{ id, label, danger? }`, where
  `danger` draws a destructive item. `create` is a row at the top of the list,
  such as "New board".
- `nav.select(id)` marks a row as selected, or none with `null`. Pressing a
  row selects it too, and the door hears `nav.select`.
- At most 1,000 rows, 16 items in a row's menu, ids of 200 characters and
  labels of 200 characters, and one list of at most 256 KiB. A list that is
  not this shape is refused with `invalid_params`, which says where.
- A door without `"sidebar": true` has no `nav`, and the sidebar keeps the
  chats beside it.

### One door across machines: the list from the worker

A page's list lives only in the page, so a client that shows the door on
several machines would have to load every machine's page to list its rows.
It does not, and the door stays one door for each machine, named for the
machine. To make it one door, let the worker set the list instead, and say
so with `"sidebarFromWorker": true` beside `"sidebar": true`:

```ts
// main.ts, in the worker.
const rows = (list: Board[]) => list.map((board) => ({ id: board.id, label: board.name }))
await studio.setDoorNav('boards', { items: rows(await listBoards()), create: { label: 'New board' } })
```

- `studio.setDoorNav(door, nav)` takes the door's id and the list in the
  shape that `nav.set` takes, and replaces the door's whole list. `selected`
  is ignored, since each client keeps its own. It rejects with
  `invalid_params` for a list that is not this shape, and for a door that
  does not say `sidebarFromWorker`. Set it again whenever the rows change.
- BuildDog keeps the last list in memory, so set it when the worker starts.
  A worker with `"background": true` starts with BuildDog.
- A client shows one door for every machine that has it. Its sidebar joins
  every machine's list, with each machine's rows under the machine's name,
  so two machines' `b1` are two rows. Choosing a row draws that machine's
  page and tells it `nav.select`. "New …" goes to the page of the client's
  own machine when it has the door, and otherwise of the first one that
  answered. A row's menu goes to the row's own machine.
- The page still hears `nav.select`, `nav.create` and `nav.menu` as above. It
  may call `nav.set` with `selected`, or `nav.select`, to say which row it
  shows, and the client follows that, but the rows come from the worker
  alone.

## Custom editors: `studio.document`

A custom editor (`contributes.customEditors`) is drawn in the tab of the file
it opens, and its `studio` has a `document`: the file as BuildDog holds it, never
its path. BuildDog keeps the rest: the unsaved state, saving (its Save, or
Cmd/Ctrl+S inside the editor), the file on disk, and the text editor, which
shares a text file's unsaved edits with the custom editor in the same window.

```ts
import type { ExtensionMount } from '@builddog/extension-sdk'

export const mount: ExtensionMount = async (root, studio) => {
  const doc = await studio.document!.session<Todo[]>({
    decode: (content) => parse(content.kind === 'text' ? content.text : ''),
    encode: (todos) => ({ kind: 'text', text: format(todos) }),
  })
  draw(root, doc.value, (next) => doc.change(next))
  const replaced = doc.onReplace((todos) => draw(root, todos, (next) => doc.change(next)))
  studio.ready()
  return () => {
    replaced.dispose()
    doc.dispose()
  }
}
```

| Member | Notes |
| --- | --- |
| `get()` | The document once BuildDog handed it over: `{ version, readOnly, content }`, `content` being `{ kind: 'text', text }` or, with `contentKind: "bytes"`, `{ kind: 'bytes', bytes }` (an `ArrayBuffer`). |
| `onDidChange(fn)` | Each document BuildDog hands over, the current one first. A new one comes when the file changed outside the editor: on disk while there are no unsaved edits, in the text editor, or reloaded. |
| `applyEdit({ baseVersion, content })` | Replace the whole content. `baseVersion` is the version the edit was made against; an accepted edit keeps it. Rejects with `conflict` (and `document`, the current one) when the document changed since, `not_permitted` when it is read only, `too_large` past 1 MiB of text or 768 KiB of bytes. |
| `onWillSave(fn)` | BuildDog is about to save: hand over anything held back. BuildDog waits up to a second for the returned promise. |
| `session(options?)` | The sync in one call. `value` is the editor's value; `change(value)` sends it as an edit after `debounceMs` (250 by default), one at a time, and before a save; `flush()` sends it now; `onReplace(fn)` hears the value replaced from outside; `decode` and `encode` turn content into the editor's value and back (text by default); `merge(base, outside, mine)`, when given, resolves an edit refused because the document changed first, and is sent instead. Without `merge` the outside version wins and the refused edit is dropped, so nothing is written over unseen. |

A document is `readOnly` when the extension holds no `workspace-files:write`,
or the person, device or browser that opened it may not write files, and
BuildDog saves nothing then. A file larger than 1 MiB of text, or 768 KiB of
bytes, does not open in a custom editor: a save travels to the BuildDog as one
request, and bytes travel in base64. When the file changes on disk while the
editor has unsaved edits, BuildDog does not hand the change over: the tab says
the file changed and offers to load it from disk or save the edits over it. A
save that finds the file changed since it was read is refused the same way. A
file deleted under unsaved edits is written back by Save. Before a save, and
before the person leaves the editor (Open with…, closing the tab), BuildDog asks
the editor for the edits it holds back (`onWillSave`, `session()` does this),
and saves nothing, or stays, when it does not answer within a second. A
binary document's unsaved edits stay with the tab when another editor of the
file is opened; leaving them for the text editor, or closing the tab, asks
whether to save them.
`createFakeFrameHost({ document: { text } })` (`/testing`) gives a test the
same `studio.document` against a fake BuildDog: `frame.document.replace(text)`
for a change made outside, `.save()`, `.edits` and `.refused`.
