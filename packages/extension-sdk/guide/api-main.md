# The worker (`main`)

The worker is the extension's background code: `main` in extension.json, a
module (`.ts`, `.mts`, `.cts`, `.js`, `.mjs` or `.cjs`) loaded as written,
with no build. It exports `activate`, as a named export or its default.
BuildDog runs it in a Node process of its own, one per extension, with a clean
environment (none of BuildDog's variables or the shell's credentials), strips
its TypeScript types in place (Node's own transpiler, every line and column
kept), loads `main` there and calls `activate` with a `studio` object. Its
output goes to the extension's log, in BuildDog's logs folder under
`extensions/`, and to `builddog-extension dev watch` as `[worker]` lines.
A worker that fails to activate says where: `src/greet.ts:4:7 message`.

When it runs:

- **On demand.** It starts when something needs it: one of its methods, a
  command, an MCP tool, a surface's `worker.request`. It is stopped after five
  idle minutes and starts again at the next call, and every listener it
  registered (`watch`, `subscribe`, `onStatus`, `watchModuleAppState`) stops
  with it. At most five on-demand workers run at once; one more waits for a
  place.
- **To keep listening across idle periods**, set `background: true`.
- **In the background.** `background: true` in extension.json starts it when
  the extension is switched on and keeps it running. At most sixteen run;
  past that the newest waits, and Settings says why.
- **Supervised.** `activate` must finish within ten seconds, and each call
  within thirty. A worker that crashes is started again after half a second,
  two seconds and five; after a fourth crash it stays stopped, shown as failed
  in Settings and in Settings ▸ Log, until it is switched off and on again.
- **Restarted on the new code** when a development folder it comes from is
  saved, or an update is installed or approved: BuildDog loads it again live,
  without a restart of BuildDog.
- **Stopped** when it is switched off or uninstalled, or its approval changes
  (an update installed): it has two seconds for its `onShutdown` hooks, then
  it is ended. A call still running fails with words that say why.

When a worker ends, for whatever reason, BuildDog stops everything that it
subscribed to and did not stop itself: its listeners, watches and follows.
That holds after its approval was taken away or narrowed too, when a stop that
the worker calls is refused, so a worker leaves nothing listening behind it.

Every call into BuildDog crosses to BuildDog's process. A call that answers data
answers a promise (`getModuleAppState`, a conversation service's `list`, a
companion's `attach` and `status`); one that answers an unsubscriber answers it
at once, and a refusal of it is written to the extension's log. BuildDog holds
each call to whoever set off the work it is part of: a call made from work
left running after that call ended (a timer, say) is refused. A
`background: true` worker's own work, which is everything `activate` and its
startup hooks set going (a poller's interval, a listener and each delivery to
it), runs as the person who approved it for as long as the worker runs. A
worker provides no services of its own.

```ts
import type { MainHost } from '@builddog/extension-sdk'

export function activate(studio: MainHost): void {
  studio.registerMethods({ /* … */ })
}
```

`activate` may be async. It registers what the worker serves: its methods
(the surfaces call them, and so does every command without an `action`) and
the handlers of the MCP tools extension.json declares. Everything else the
extension adds is declared in extension.json. Types: `MainHost`,
`ExtensionActivate`, `ExtensionCommandContext` in
`@builddog/extension-sdk`.

Use a worker only when the idea needs Node, a service only the worker has, a
command that runs your code, MCP tools, or work with no window open. It takes
the `worker` tier, the most the person is asked to allow.

Write only erasable TypeScript: an `enum`, a `namespace` or a parameter
property needs code, so it fails to load, and there is no JSX. Relative imports
may leave out the extension (`./methods` finds `methods.ts`, and `./methods.js`
does too). A worker runs as plain Node: `electron` is never there to require.
`@builddog/extension-sdk` resolves from the extension's own
`node_modules` when it has one, else from the SDK of the BuildDog running it; a
packed extension has no `node_modules`, so copy any other package into the
extension or bundle it and import the bundle. It may start worker threads from
other files it ships: ship each as JavaScript and start it with
`new Worker(studio.getAssetPath('src/thread.mjs'))`.

## Commands

A command in extension.json without an `action` runs the worker method of the
same name. Declare it with `registerMethods`, access `operate`. Its params are
an `ExtensionCommandContext`: `where` it ran from (`palette`, `topBar`,
`file`, `notification`), the `workspaceId`, and what the menu was opened on
(`filePaths`, `notification`).

```ts
import type { ExtensionCommandContext, MainHost, ModuleMethodParsed } from '@builddog/extension-sdk'

const readContext = (value: unknown): ModuleMethodParsed<ExtensionCommandContext> =>
  typeof value === 'object' && value !== null && 'where' in value
    ? { ok: true, params: value as ExtensionCommandContext }
    : { ok: false, message: 'Run it from a menu.' }

export function activate(studio: MainHost): void {
  studio.registerMethods({
    'remember-files': {
      access: 'operate',
      params: readContext,
      handler: async ({ workspaceId, filePaths = [] }) => {
        // …
        return { ok: true, result: null }
      },
    },
  })
}
```

`npm run check` lists the methods the worker registered: a command without an
`action` needs an `operate` method of its name there, and in BuildDog it does
nothing useful without one.

### Taking over one of BuildDog's actions

A worker command may declare `"replaces": "<action>"`: any of the command
actions a declarative command may run (the manifest topic lists them), but
Settings and the command palette, which lead the person back to the switch
that turns a replacement off. When the person fires that action from its shortcut, the palette or a
menu, BuildDog runs the command instead, with `where: 'replaces'` and
`replaces` naming the action. If the worker fails, or has not answered within
2 seconds, BuildDog runs its own, and the extension's log says why. The person
sees each replacement before approving the extension, and it counts as access:
adding one asks again. They can switch replacements off on the extension's
page. When two extensions replace one action, the one installed first does,
and the other's log says so. An extension that is switched off, killed or not
approved replaces nothing. Every palette row for an action, its menu item and
its shortcut go to the replacement; the buttons BuildDog draws for an action run
BuildDog's own (the sidebar's toggle and its back and forward arrows, the pane's
and panels' toggle buttons, a new chat or terminal button, the open palette's
own Go to file tab), as does a chat's send-and-new.

To wrap BuildDog's action rather than replace it, call `studio.runCommand(action)`
(needs `workspace:operate`): it runs BuildDog's own in the window whose call set
the command off, never a replacement, so it cannot call your command back. Work
no window set off (an event, a background worker) is refused `no_window`.
BuildDog's action still runs once: when BuildDog already ran its own because your
command was past its 2 seconds, your `runCommand` of that action is not run
again (the log says so), and when your command ran it and then fails, BuildDog
does not run it a second time.

```ts
'notes.sidebar': {
  access: 'operate',
  params: readContext,
  handler: async () => {
    await studio.runCommand('workspace.sidebar.toggle')
    // … then your own part
    return { ok: true, result: null }
  },
},
```

## `studio`

| Member | Notes |
| --- | --- |
| `moduleId`, `supports(capability)` | Your install key (`local.<id>` for a folder install and a development folder); ask `supports` before using a capability. |
| `listChatRuntimes()` | `Promise<[{ id, label, available, models, lastSelected }]>`: the agent runtimes a chat can run on, with missing ones `available: false`. `id` is the runtime id every `cli` takes. May probe (cached a minute). `supports('chat-runtimes')`. `providers:read`. |
| `registerMethods<Contract>(methods)` | Methods that frames call with `studio.methods<Contract>()`, and the methods your commands run: each `{ access: 'read' \| 'operate', params, handler }`. `params` validates what was sent (`{ ok: true, params }` or `{ ok: false, message }`, answered `invalid_params`); the handler gets `(params, { clientId, commandId? })` and answers `{ ok: true, result }` (JSON) or `{ ok: false, code, message }`. Names: a lower-case letter, then letters, digits, dots, dashes. Needs no permission. |
| `emit(topic, payload?)` | Push a signal to every open frame (`studio.on('push', cb)`). No replay. A surface panel needs none: change its model, and every viewer sees it. |
| `openPanel({ panel?, workspaceId?, args? })` | Show one of your own panels, with an argument that it reads, in a workspace's pane. Answers `{ revealed }`. Below, under Opening your panel. `supports('open-panel')`. |
| `events.on(event, handler)` | Hear one of the BuildDog events extension.json lists (`contributes.events`): `{ dispose() }`. A worker that is not running is started to hear one. Each needs its permission; the `events` topic has the table. `supports('events')`. |
| `registerMcpTools(tools)` | Serve the MCP tools extension.json declares (`contributes.mcpTools`). A tool not declared there is refused; the declaration's `description` and `access` are what agents see. Needs `tools:contribute`. |
| `registerPanels(panels)` | Hand BuildDog the surface panels that the worker owns, made with `definePanel` from `@builddog/extension-sdk/surfaces`. Each must be declared in extension.json with `"ui": "surface"`. Check `studio.supports('surface-panels')` first: a BuildDog without it throws. See the section below and the `panels` topic. |
| `ensureSkillInstalled(root, id)` / `getSkillStatus(root, id)` | Put one of BuildDog's own skills in a workspace, or check without writing (below). `workspace:operate` / `workspace:read`. |
| `getModuleAppState(key)` / `watchModuleAppState(cb)` | Your extension's app state (what its surfaces and its settings section write), read-only, with no window open. `settings:own`. |
| `getWorkspaceGitInfo(workspaceId)` | `{ ok, branch, remotes: [{ name, url, github? }] }`, read by git from the workspace's folder. Checked: `workspace:read`. |
| `getModuleDataDir()` | A private directory under user data for data past the 1 MB value limit; removed at uninstall. `storage:own`. |
| `getAssetPath(relative)` | Absolute path of a file your extension ships (a worker thread, WASM, a data table); verified files only. |
| `runCommand(action)`                                             | One of BuildDog's actions (a command `action` or `replaces` names), run in the window whose call set this code off: always BuildDog's own, never a replacement. Refused `no_window` for work no window set off. `workspace:operate`.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `setDoorNav(door, nav)` | Set the sidebar list of one of your frame doors that says `"sidebarFromWorker": true`, in the shape that a page hands `studio.nav.set` (`selected` is ignored). BuildDog keeps the last list and every client reads it without loading the page, so a door on several machines is one door whose list joins theirs. Rejects `invalid_params`. The `api-renderer` topic, "One door across machines". |
| `notify({ severity, title, body?, target? })` | A row in Settings ▸ Log of every open window, under the extension's name, and an `error` also shows a toast. The log is for what went wrong: only `warning` and `error` reach it, and an `info` notify files nothing (say routine news in the panel itself, or with `toast` from a frame). `target: { surfaceId }` (one of your own doors) gives the row an Open that lands there. Dropped: an identical repeat within 10 s, or more than 20 rows in 10 s — fold a burst into one row. Rows sent before a window opens are kept (last 50). A `notification` menu item in extension.json adds a command to your rows. `supports('notifications')` is false where no window can show it. `notifications:show`. |
| `onStartup(hook)` / `onShutdownBegin(hook)` / `onShutdown(hook)` | Start watchers on startup; stop loops at shutdown begin; release everything at shutdown. |
| `requireService(token)` / `getService(token)` | Host services by token (below). `requireService` throws when absent. |
| `registerSidecar(spec)` | A declaration only; the host does not spawn an extension's sidecars. |

## Services

Each helper closes over `studio.moduleId`, so an extension only ever reaches
its own data.

| Helper / token | Permission | What |
| --- | --- | --- |
| `getConversationService(studio)` | `conversation:own` | The extension's own chats — the `conversations` topic |
| `getModuleStorage(studio)` | `storage:own` | JSON key-value store, per workspace (`workspaceRoot`) or global; 1 MB per value; atomic writes |
| `getSecretsService(studio)` | `secrets:own` | API keys the host holds and sends only to named origins — the `brokers` topic |
| `getGitHubService(studio)` | `github:api` | GitHub API calls with the person's sign-in — the `brokers` topic |
| `getScheduledAgentsService(studio)` | `schedules:own` | Create/list/update/remove/run the extension's own scheduled agents, and hear when they change (`onChanged`) and when one starts a chat (`onRun`) |
| `getCompanionAgentsService(studio)` | `agents:companion` | A workspace-bound background agent with a structured `runStructured` task API |
| `getTextGenerationService(studio)` | `agents:generate` | One prompt answered by the person's own Claude Code or Codex with no chat or workspace — the `conversations` topic |
| `studio.requireService(WorkspaceContextToken)` | `workspace:read` | `get(id)`, and `list()` of open workspaces `{ id, name, folderPath, mode, open }`; `list({ includeClosed: true })` adds the ones closed on this machine (`open: false`, `closedAt`) |
| `studio.requireService(WorkspaceServiceToken)` | `workspace:operate` | `create({ name, folderPath })` a workspace |
| `getUsageService(studio)` | `usage:read` | Token usage of every agent session on the machine — below |
| `getUsageLimitsService(studio)` | `limits:read` | How full the person's Claude Code and Codex plans are, and until when a CLI is held back — below |
| `getTerminalService(studio)` | `terminals:send`, `terminals:read` | The person's terminals: `send`, `create`, `read`, `close`, `list` — the `events` topic |
| `getActivityService(studio)` | `conversation:read` | The person's BuildDog chats, their prompts and what the agents did, read-only — below |
| `getPullRequestService(studio)` | `pull-requests:read` | A GitHub pull request's state, title, checks and merge time, and a watch that hears it move — below |

## Settings in the worker

What your settings section and your other surfaces write with
`setModuleAppState` is one namespace, and the worker reads it with
`studio.getModuleAppState(key)` — the value the person chose, persisted, with no
window open. `studio.watchModuleAppState(cb)` hears it change. Read-only from
the worker; no second store. The worker runs in a process of its own, so the
read answers a promise.

```ts
const every = (await studio.getModuleAppState<number>('pollMinutes')) ?? 15
const stop = studio.watchModuleAppState((values) => reschedule(Number(values.pollMinutes ?? 15)))
studio.onShutdown(stop)
```

## MCP tools

Declare each tool in extension.json, with its parameters (`inputSchema`,
required: agents see it before the worker has ever run), then serve it from
`activate` with a schema that takes no more:

```json
"permissions": ["tools:contribute"],
"contributes": {
  "mcpTools": [
    {
      "name": "wordcount_count",
      "description": "Count the words in a piece of text.",
      "access": "read",
      "inputSchema": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] }
    }
  ]
}
```

```ts
studio.registerMcpTools([
  {
    name: 'wordcount_count',
    description: 'Count the words in a piece of text.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    handler: async (args) => ({ content: [{ type: 'text', text: String(String(args.text).split(/\s+/).length) }] }),
  },
])
```

- A tool the worker registers that extension.json does not declare is
  refused. The declaration's `description` is what agents are told, and its
  `access` decides whether the tool counts as changing anything (`operate`) or
  only reading (`read`), whatever the registration says.
- Tool names are lower-case letters, digits and underscores. They are a public
  contract: keep them stable, in a family of your own named for the extension
  (`decisions_record`, `decisions_list`). The gateway serves names verbatim. A
  name that matches a core tool (`workspace_list`), falls in a shell family
  (`browser`, `editor`, `tour`, `terminal`) or matches another
  extension's tool is a registration error naming the conflict. Keep out of
  the core families too (`agent`, `cli`, `conversation`,
  `extension`, `local_server`, `marketplace`, `module`, `pull_request`,
  `schedule`, `tailnet`, `workspace`, `worktree`, `studio`, `builddog`,
  `app`): new core tools land there.
- `context.metadata` says who is calling. `verified: true` means a launch token
  or the tailnet proved it; a chat BuildDog launched is always `studio-agent`,
  verified, with `workspaceId` and `agentId`, and `agentName` / `cliId` when
  the launch recorded them. Anything else declared its identity: never label
  that as verified authorship.
- `args` comes from an agent: validate every field; return `isError: true`
  with a sentence the agent can act on rather than throwing.
- While the extension is off its tools stay listed and answer with an
  "enable the extension" error.
- A tool may answer with a picture as well as text: an `image` item holds
  the image as base64 and its `mimeType`, and reaches the agent as it is.
  A hidden page (below) can draw one.

```ts
handler: async () => ({
  content: [
    { type: 'text', text: 'The board, as a picture.' },
    { type: 'image', data: pngBase64, mimeType: 'image/png' },
  ],
}),
```

## Hidden pages

Some work needs a browser and not a window: measuring text with a canvas,
laying out a diagram, or drawing a picture to hand an agent. A worker has
Node and no DOM, so it asks a hidden page to do that work. A hidden page is
a page with a DOM that nobody sees. Only the extension's own worker calls it.

Declare the page in extension.json. It needs the worker tier:

```json
"main": "dist/main.cjs",
"contributes": {
  "hiddenPages": [{ "id": "measure", "entry": "src/measure.ts" }]
}
```

The entry is loaded as a frame's entry is. It imports only its own files,
by relative paths, and its `mount(root, studio)` says which methods the
worker may call:

```ts
import type { HiddenPageStudio } from '@builddog/extension-sdk'

export function mount(_root: HTMLElement, studio: HiddenPageStudio): void {
  const context = document.createElement('canvas').getContext('2d')!
  studio.serve({
    measure: async (params) => {
      const { text, font } = params as { text: string; font: string }
      context.font = font
      return { width: context.measureText(text).width }
    },
  })
}
```

The worker calls it by its id:

```ts
if (studio.supports('hiddenPages')) {
  const { width } = await studio.hiddenPage('measure').call<{ width: number }>('measure', {
    text: 'Hello',
    font: '16px sans-serif',
  })
}
```

- BuildDog starts the page on the worker's first call and keeps it while
  the worker runs. It starts the page again after a crash, and stops it when
  the worker stops or the extension is switched off or removed. A page whose
  `mount` throws is not started again for that call.
- Params and answers are structured clones, so they may hold typed arrays,
  maps and dates but not functions. Each may be 16 MiB
  (`HIDDEN_PAGE_MAX_BYTES`).
- A call waits 30 s for its answer (`HIDDEN_PAGE_CALL_TIMEOUT_MS`), counted
  from when the page is ready. `call(method, params, { timeoutMs })` waits
  longer or shorter, up to 10 minutes. A call that times out does not stop
  the page. The call that BuildDog made into the worker keeps its own limit:
  an MCP tool's handler, for one, has 30 s in all, page or no page.
- A call that fails rejects with an error whose `code` says why:
  `unavailable` (no page can run here, or it would not start),
  `not_declared` (extension.json lists no page with that id),
  `unknown_method`, `invalid_params`, `too_large`, `timeout`, or `failed`
  (the method threw, and its message comes with it).
- The page is sandboxed as a frame is. It has an opaque origin, reaches no
  network, keeps no storage, and cannot reach BuildDog's windows. What it
  prints with `console.error` and `console.warn`, and what it throws, goes to
  the extension's log.
- A page runs only where the desktop app runs the worker's server. On a
  headless server, in WSL or over SSH, `studio.supports('hiddenPages')` is
  false and every call rejects with `unavailable`. Have a plan for that case,
  such as a smaller answer or an error that the agent can act on.
- `mountHiddenPage` in `@builddog/extension-sdk/testing` mounts the entry in
  a test, by the same rules, and `createFakeMainHost({ hiddenPages })` hands
  it to the worker under test. Its handlers run in the test's own runtime,
  so run that test in a DOM environment when they need one.

## Surface panels

A surface panel is a panel that the worker owns as data and every BuildDog
client draws with its own controls (the `panels` topic has the whole story,
and the `components` topic the controls). The worker defines it and registers
it once:

```ts
import { action, bind, definePanel, Text, Button, Stack } from '@builddog/extension-sdk/surfaces'

const counter = definePanel<{ count: number }>({
  id: 'counter',
  layout: Stack({ children: [Text({ text: bind('/count') }), Button({ text: 'Add', onPress: action('add') })] }),
  load: () => ({ count: 0 }),
  actions: { add: ({ model }) => model.write('/count', (model.read('/count') as number) + 1) },
})

export function activate(studio: MainHost) {
  if (studio.supports('surface-panels')) studio.registerPanels([counter])
}
```

- `definePanel(definition)` checks the layout against the catalogue, and
  that every action which it sends has a handler in `actions`, and
  answers the panel: `model(workspaceId)` reads and changes the shared model
  of a workspace from anywhere in the worker (a timer, an event, an MCP tool),
  `setLayout(layout)` sends a new layout to every viewer, `viewers()` lists
  who has it open, `view(viewerId)` and `views(workspaceId)` write one
  viewer's own data or that of every viewer of a workspace, and `settled()`
  resolves once every change has gone out. `forget(workspaceId)` drops the
  model of a workspace that nobody views, such as one that was removed, and
  answers false while someone does. A model is never dropped by itself.
- The definition's `load(workspaceId)` reads a workspace's model when its
  first viewer opens the panel, `view(opening)` makes a viewer's own data
  from what `openPanel` handed it, `leave(viewer)` hears of a viewer that
  went, and `actions` handles each named action.
- A panel with a `load` refuses a write to a model that has not loaded yet,
  since the load would overwrite it. A handler's model is always loaded.
  Anywhere else, await `ready()` first, which loads it once:
  `const model = counter.model(workspaceId); await model.ready(); model.write('/count', 0)`.
- A handler runs as the viewer who pressed: `viewer.invoker` is their client
  and what it was granted. It may write that viewer's `view`, now or later.
  Every action is answered: returning applies it, and `edit.refuse(sentence)`
  refuses it with a sentence that the viewer shows.
- `openPanel` works the same for a surface panel: its `args` arrive in the
  viewer's view, and a panel that is already open starts its view again.

The seam that BuildDog drives is `panel.server` (`SurfacePanelServer`):
`subscribe(viewer)`, `reopen(viewerId, args)`, `receive(viewerId, up,
invoker)` and `unsubscribe(viewerId)`, with messages that go down to one viewer as
`SurfaceDown` and come up as `SurfaceUp`. A worker never calls it; BuildDog
does, and so does the testing kit's `openSurface`.

BuildDog shows a surface panel to the clients of the machine that runs your
worker which may read its extensions. For a WSL distribution or an SSH machine,
that is the desktop's window that runs chats there (the `start` topic, "Where
it runs, and who draws it"). The desktop window, a paired window, a
browser tab and the phone draw a surface panel. An action of a client that may not operate
extensions, such as a device paired only to read the chats, is refused with a
sentence that names it before your handler runs. When your worker stops, each viewer
is told in a sentence, and when it starts again, each gets a fresh snapshot.

## Opening your panel

`studio.openPanel({ panel?, workspaceId?, args? })` shows one of your own
panels as a tab of a workspace's pane, and hands it an argument. An MCP tool
uses it to show the person the thing that an agent just made or found:

```ts
handler: async (args, context) => {
  const note = await saveNote(String(args.text))
  const { revealed } = await studio.openPanel({
    panel: 'notes',
    ...(context?.metadata.workspaceId ? { workspaceId: context.metadata.workspaceId } : {}),
    args: { noteId: note.id },
  })
  return { content: [{ type: 'text', text: revealed ? 'Saved, and shown in the Notes panel.' : 'Saved.' }] }
}
```

- An extension opens only its own panels: BuildDog stamps your extension's id
  on the request. `panel` is one of the ids in `contributes.panels`, and your
  first panel opens when it is left out. A panel that extension.json does not
  list is refused with `invalid_params`.
- `workspaceId` names the workspace whose pane shows the panel. A window that
  shows that workspace opens it in front, and the answer is
  `revealed: true`. When no window shows it, a window that holds it opens the
  tab behind, where the person finds it when they get there, and the answer is
  `revealed: false`. Without a workspace, the panel opens in the workspace
  that the person's window shows. With no window to show it in, nothing opens
  and the answer is `revealed: false`, which is not an error.
- When an agent's tool call set the open off and the agent's connection is
  bound to a workspace, the panel opens in that workspace even when you leave
  `workspaceId` out, and naming another workspace is refused with
  `forbidden`.
- It never brings a window forward, never moves the person to another
  workspace, and never takes the keyboard from what they are typing in.
- While the person is typing in the workspace, or has the keyboard in its
  pane, the panel's tab opens behind the tab in front. The pane stays open or
  closed as it was, and the answer is `revealed: false`. An open that a call
  from one of your surfaces set off, such as a press on a button in another
  of your panels, is the person asking, so it is never held behind for this.
- Only an open that an agent's tool call or a call from one of your surfaces
  set off may bring the tab to the front. An open from your worker's own work,
  such as a timer or one of BuildDog's events, always opens the tab behind and
  answers `revealed: false`.
- One tab shows each panel. Opening a panel that is already open hands the
  open panel the new argument (a surface panel's view starts again from it,
  and a frame hears `on('open')`), and does not open a second tab.
- `args` is JSON of at most 8 KiB (`PANEL_OPEN_ARGS_MAX_BYTES`), nested at
  most 32 levels deep (`PANEL_OPEN_ARGS_MAX_DEPTH`): pass an id and let the
  panel read the rest. A larger one, a deeper one, or one that is not JSON,
  is refused with `invalid_params`. Each open hands the argument over once. A
  panel that is drawn again later, for example after a save in a development
  folder, and a tab that is restored when BuildDog starts again, open with
  none. An open without an argument hands over nothing.
- A surface panel reads the argument as `opening.args` in its `view(opening)`,
  and a frame as `studio.surface.args`. Treat it as a request from an agent or
  from your own worker: show what it names, and never act on it, by writing,
  sending or deleting anything, without the person.
- Each extension opens a burst of 4 panels, then one more every 10 seconds
  (`PANEL_OPEN_RATE_LIMIT`). An agent's `extension.open` of your panels has
  a budget of the same size for each caller, apart from yours, so no agent
  can use up your opens. Past that, the call is refused with
  `rate_limited`, and the error's `retryAfterMs` says when to try again. A
  refused argument still spends an open.
- It needs no permission of its own. Your extension must be switched on and
  approved, and whoever set the call off must be able to read your
  extension's surfaces.
- An open that a paired device, another app or a browser tab set off does
  nothing and answers `revealed: false`, because the panel would run as the
  person at this machine. An agent on this machine may open your panel with
  an argument on any permission preset, because your own tool built that
  argument.
- `openPanel` and `extension.open` reach only the windows of the machine that
  your extension runs on. A paired window and a browser tab do not hear the
  request, so they do not open the tab for you. A person in a paired window
  can still open your surface panel from the plus menu of a pane that belongs
  to this machine, and that window then draws it.
- `revealed: true` means that the focused window on this machine shows the
  workspace and brought the panel's tab to the front. Otherwise the answer is
  `revealed: false`. It is information about the window, not a promise that
  the person is looking at it.
- In tests, the fake main host records each open in `panelOpens`, and
  `revealPanels` sets what it answers. A fake frame host given that main host
  hands the argument to its open panels.

## Scheduled agents

A scheduled agent is a prompt and a cron schedule: each time the schedule
comes round, a new chat starts in `folderPath` with the prompt as its first
message, on the CLI, model, permissions, skills, MCP servers and worktree
setting recorded. `getScheduledAgentsService(studio).create(draft)` validates
the draft (a cron that does not parse, or never comes round, is refused with
the reason) and answers `{ ok: true, agent }` with `agent.nextRunAt`. The
extension sees and changes only the ones it created; the person sees them in the
sidebar with their own, and can close them.

Give each a `name` (its sidebar title; absent, the prompt's first line) and a
`tag` (your own label, never shown). `onRun((agent, run) => …)` names each
run's chat as it starts — one-time schedules included, before they close —
and that chat, which your conversation service reaches, carries
`scheduledAgentId` and `scheduledAgentTag`. A time missed while the app was
closed is not replayed (a one-time schedule's is, once, at start-up); times
missed in sleep run once on waking; a time that comes while the last run is
still working is skipped. `supports('scheduled-agent-runs')`.

## Companion agents and their tools

`await getCompanionAgentsService(studio).attach(spec)` gives a background agent bound
to a workspace; `runStructured({ prompt, validate, tools? })` runs one task
and returns validated JSON. The agent asks before every tool it uses, and
`tools` decides the answer:

- `'none'` (default): denied, and the agent is told up front it has no tools.
  Use it whenever the prompt carries text you did not write.
- `'ask'`: left open for the person. Show the `approval_requested` events from
  `onEvent` and relay their answer with `handle.respondToApproval({ requestId,
  decision: 'once' | 'deny' })`; allowing needs `conversation:own`.
- `'auto'`: approved without asking, except the requests that only a person
  may answer, which wait for the person as they do under `'ask'`. Needs
  `conversation:bypass` (the run is refused without it).

`engine: { cli, model }` takes a runtime id (`claude-code`) or a provider id
(`claude-agent`). `supports('companion-tools')`; a host without it approves every
tool call whatever `tools` says, so do not feed it untrusted text there.

## Usage, usage limits and activity

**Usage.** `getUsageService(studio).query({ from, to, groupBy })` sums tokens
(`input`, `output`, `cacheRead`, `cacheWrite`) and requests over BuildDog chats
and terminal Claude Code / Codex sessions, each request once. `groupBy`:
`day`, `model`, `provider`, `workspace`, `session`. Tokens only — price them
yourself. The first query waits for the first read of the logs; `onChanged`
says when to query again. Do not read `~/.claude` or `~/.codex` yourself.

**Usage limits.** `getUsageLimitsService(studio).get()` answers the plan
limits the agent CLIs on this machine reported to BuildDog while they ran, and
`onChanged(cb)` hands you the new ones whenever a reading changes them. Each
snapshot is one CLI's plan, named by the runtime id you pass to `create`
(`claude-code`, `codex`), with `limited` and `resetsAt`: whether every chat on
that CLI is held back now, and until when (null when the CLI did not say).
Its `windows` are the plan's windows (`usedPercent`, `resetsAt`, `status`).
A window with `scope: 'model'` meters one model and holds back only the chats
on it; its `model` names the family it meters (`opus`), where the CLI says
which.

```ts
import { getUsageLimitsService, usageLimitFor } from '@builddog/extension-sdk'

const limits = await getUsageLimitsService(studio).get()
const { limited, resetsAt } = usageLimitFor(limits, { cli: 'claude-code', model: 'claude-opus-4-1' })
if (limited) startAt(resetsAt) // null: the CLI did not say when; wait for onChanged
```

`usageLimitFor` answers for a CLI and a model: held back while the CLI is
`limited` or a window of that model's family is at its limit, until the last of
them resets. Nothing is told when a reset time passes, so compare `resetsAt`
with the clock yourself. BuildDog reads limits from Claude Code and Codex only,
and only for a subscription: a CLI on an API key, and every other CLI (Cursor,
OpenCode, Grok and the rest), has no snapshot, and BuildDog cannot say whether
it is limited. The exception is a CLI that a usage-limit provider covers (the
`usage-limits-providers` topic): its snapshot is the provider's reading,
whatever the CLI is signed in with. A limit is otherwise learnt from the CLIs
as they run, never asked of the provider, so a plan nobody used since BuildDog
started shows the last run's reading. They are this machine's: the plans its CLIs are signed in to, which
are the ones your chats spend, since your chats run here. A chat a limit
stopped says so in its summary (`usageLimit`, the `conversations` topic),
when the extension holds `limits:read`.
`supports('usage-limits')`.

**Activity.** `getActivityService(studio)`: `listChats({ from?, to?,
workspaceId? })` and `prompts({ from, to, workspaceId?, limit? })` — the
person's messages with the tail of each reply. Open
workspaces only. `conversation:read` is flagged broad in the consent
prompt; ask for it only when reading the person's chats is the extension's point.

**What the agent did in a chat.** The same service reads any chat's *steps*,
live and from its history. A step is one run of work: the words that the agent
wrote before it, then its tool calls until it next said something. Check
`supports('activity-steps')`.

```ts
import { getActivityService, type ActivityStep, type MainHost } from '@builddog/extension-sdk'

export function activate(studio: MainHost): void {
  if (!studio.supports('activity-steps')) return
  const activity = getActivityService(studio)
  const steps = new Map<string, ActivityStep>()
  const stop = activity.followSteps({ workspaceId: 'ws', agentId: 'chat' }, { turnLimit: 20 }, (frame) => {
    if (frame.type === 'snapshot') steps.clear()
    const items = frame.type === 'snapshot' ? frame.page : frame.type === 'changed' ? frame : null
    for (const step of items?.steps ?? []) steps.set(step.id, step)
  })
  studio.onShutdown(stop)
}
```

- `steps(ref, { before?, turnLimit? })` answers `{ ok, page }`: the newest
  turns, oldest first. `page.before` reads the page of turns before it, and is
  null when there are none. A page can be empty and still have a `before`.
- `followSteps(ref, { afterSeq?, generation?, turnLimit? }, onFrame)` sends a
  `snapshot`, a `synchronized` fence, then `changed` frames of whole items: put
  each in place of the one with its id. Come back with the last `seq` and
  `generation` and it sends only what changed since, or a snapshot with
  `reset: true`, which replaces everything you hold. Changes go out at most
  four times a second. An `error` frame ends the stream. It returns what stops
  it.
- `stepDetail(ref, callId)` answers `{ ok, detail }`: one call's `input` and
  `output`.

A page, and a `changed` frame, hold four lists:

- `steps`: `said` (the agent's words, as the chat shows them), `thought` (what
  the chat shows there as thinking), `summary` ("Edited 2 files"), `calls`,
  `added` and `removed` lines, `failed`, `state`, `startedAt`, `endedAt`. Some
  models put the sentence that explains the next calls in their thinking, so
  read `said ?? thought` for the reason. Neither is there when the agent gave
  none.
- `messages`: what the person sent, in its place in time, also while the agent
  was working.
- `lanes`: the sub-agents. A step's `laneId` is its lane, null for the chat's
  own agent. A lane has its `parentId`, and the `stepId` that started it.
- `turns`: how each turn ended, and its `reply`.

A field that an agent does not report is absent. The ids are the chat's own:
a message's, a turn's and a call's id, with a step named by its first call and
a lane by the call that started it. A lane or a turn with no `startedAt` began
on an earlier page. When you hold both pages, the newer one says how it goes
on, and the older one says where it began (`turnId`, `parentId`, `stepId`).

The limits: `turnLimit` is 1 to 100 (10 when absent) and counts messages; a
page reads at most about 8 MB of the chat's log; each text is at most 32,768
characters and says when it was cut (`saidCut`, `replyCut`); a call lists at
most 100 files; a detail keeps at most 5 MB (`cut`). Fields with a
secret-shaped name are redacted, but a secret inside a text is not: a command
that printed one has it in its output.

In a test, `activity.setSteps(ref, items)`, `changeSteps(ref, items)` and
`setStepDetail(ref, callId, detail)` arrange a chat and tell its followers.

## Pull requests

BuildDog already reads every GitHub pull request its chats open, through the
person's `gh`, on one schedule: every two minutes while a window is in front,
every ten while none is, until it merges or closes. `getPullRequestService(studio)`
reads what that schedule read, so an extension never asks GitHub on a schedule
of its own. `supports('pull-requests')`.

```ts
import { getPullRequestService, type MainHost } from '@builddog/extension-sdk'

export function activate(studio: MainHost): void {
  const pullRequests = getPullRequestService(studio)
  studio.registerMethods({
    'card.status': {
      access: 'read',
      params: (value) => ({ ok: true, params: value as { url: string } }),
      handler: async ({ url }) => {
        const read = await pullRequests.get({ url })
        if (!read.ok) return { ok: false, code: read.code, message: read.message }
        const { state, checks, mergedAt } = read.pullRequest
        return { ok: true, result: { state, failing: (checks?.failed ?? 0) > 0, mergedAt } }
      },
    },
  })
}
```

- `get({ url })` answers `{ ok: true, pullRequest }`: `url` (canonical),
  `number`, `title`, `state` (`open`, `merged` or `closed`), `isDraft`,
  `checks` (`{ passed, failed, pending }`, counted run by run on the head
  commit; null until a read carried them), `mergedAt` and `readAt` (when
  BuildDog last read it). It answers what BuildDog holds, and reads the pull
  request only when it never has, or when it is open, on no watch and read
  more than a minute ago. Refusals: `invalid_input` (not a pull request URL),
  `not_github` (BuildDog reads GitHub's only), `unavailable` (never read, and
  BuildDog cannot read it now: it may not exist, the person's sign-in may not
  reach it, or `gh` cannot reach GitHub), and `limit_reached`. A pull request
  that could not be read is not asked for again for ten minutes.
- `watch({ url }, listener)` holds the pull request on BuildDog's watch, and
  calls `listener` with it as it stands and at every read that changes its
  state, title, draft, merge time or checks. A held pull request is read
  however old it is, until it merges or closes. It answers the function that
  stops the watch.
- BuildDog keeps its limits for each extension, so that no extension can
  crowd out the chats' own reads. An extension may hold 50 different pull
  requests at once, or 100 watches counting each watch of the same one, and
  `watch` throws `limit_reached` past that. An extension may also ask GitHub
  30 times in ten minutes, with at most five reads waiting at once. A `get`
  that has to ask GitHub pays for one of those reads, and so does a watch of
  a pull request that BuildDog has not read yet. Past that, `get` answers an
  older reading where BuildDog has one, and `limit_reached` where it has
  none, and `watch` throws `limit_reached`. Watching is still the cheaper way
  to follow a pull request, because after its first read a watched one is
  read with every other in one batched question. The testing kit's fake keeps
  the same limits on its fake clock, so a test of a worker that polls `get`
  sees the same refusals.
- A watch lasts as long as its listener. An on-demand worker is stopped after
  five idle minutes, and its watches stop with it. An extension that must
  hear a merge whenever it happens sets `background: true`, so that its worker
  runs for as long as the extension is on. BuildDog does not keep a watch
  across worker runs, so the worker watches its pull requests again each time
  it starts, from the URLs it keeps in its own storage. BuildDog lets go of
  every watch an extension has when its worker stops, for whatever reason.
- Pull requests are read by URL with this machine's `gh`, so a chat on a
  paired machine is no different: its pull request is read here like any
  other. A machine with no `gh`, or one not signed in, answers what it last
  read, and `unavailable` for a pull request it never read.

## Storage

```ts
const storage = getModuleStorage(studio)
const saved = await storage.get({ key: 'state', workspaceRoot })   // { ok, value, found } | { ok: false, code, message }
await storage.set({ key: 'state', value: { count: 1 }, workspaceRoot })
const { keys } = await storage.list({ workspaceRoot, prefix: 'decision.' })  // one record family
const many = await storage.getMany({ keys, workspaceRoot })        // { ok, values } — unset keys are absent
const stop = storage.watch({ workspaceRoot }, ({ keys }) => refresh(keys))  // own writes at once; another window's within ~2 s
```

Keys match `^[a-z0-9][a-z0-9._-]{0,63}$`. Omit `workspaceRoot` for the
extension's global store. The host decides where files go (`modules/<id>/` in
the project's store in the person's home, or app data); never write your own
files in the home folder or the workspace for its state. Workspace keys are
not in the project's folder, so they never show in its `git status` and do not
travel with a clone.

Past the 1 MB value limit (caches, indexes, blobs), use
`studio.getModuleDataDir()`: a directory of your own under the app's user data,
created on demand and removed when the extension is uninstalled. Lay it out
however you like; it is per machine and never synced.

## Skills

An extension ships its own skills with `contributes.skills` in extension.json
(the `manifest` topic). The worker can also put one of BuildDog's own skills in a workspace before it starts a chat that
uses it. `ensureSkillInstalled(root, id)` writes it; `getSkillStatus(root, id)`
answers the same question without writing, for a door that shows "installed
in this project". Both never throw and answer a `ModuleSkillStatus`
(`installed`, `updated`, `missing`, `update-available`, `local`, `modified`,
`delivered-at-launch`, `missing-source`, `missing-workspace`, `unknown-skill`,
`install-failed`).
