# Which surface

Pick the smallest surface and the lowest tier that do the job.
`extension.create` takes a `template` that starts from one of these, and
`parts` (`main`, `mcp`, `settings`, `door`) add more; in an existing project,
`npx --no-install builddog-extension add <part>` does the same.

## What extension.json adds

| The idea needs… | In extension.json | Tier | Template |
| --- | --- | --- | --- |
| A palette entry for one of BuildDog's own commands | `commands[]` with an `action` | `declarative` | settings-section |
| A palette entry that runs your code | `commands[]` without `action`, served by a worker method of the same name | `worker` | file-action |
| An item in a file's menu in the Files tree | `menus[]` `where: "file"`, naming a contributed command | `declarative` (`worker` for your code) | file-action |
| An action on one of your own log rows | `menus[]` `where: "notification"` | as above | — |
| A button in the top bar | `topBarItems[]` with a `command` or a `door` | `declarative` | top-bar-item |
| A tab in a workspace's pane: lists, forms, tables, trees, boards, drawers and dialogs, drawn in the desktop window, a paired window, a browser tab and the phone | `panels[]` with `"ui": "surface"` and no `entry`; the worker defines it with `definePanel` and hands it to `registerPanels` (the `panels` topic) | `worker` | surface-panel, panel |
| A tab that draws its own page, in a desktop window or a browser tab | `panels[]` with `"ui": "html"` and an `entry` (the end of the `panels` topic) | `ui` | blank, chat-companion |
| A page of its own that fills the window, with a row on the Extensions page, drawn with BuildDog's own controls in the desktop window, a paired window, a browser tab and natively on the phone; with `"sidebar": true`, its own list in the sidebar | `doors[]` with `"ui": "surface"` and no `entry`; the worker defines it with `definePanel` and hands it to `registerPanels` (the `panels` topic) | `worker` | door |
| A page of its own that fills the window and draws its own pixels, in a desktop window, a browser tab and a web view on the phone; with `"sidebar": true`, its own list in the sidebar | `doors[]` with an `entry` | `ui` | top-bar-item |
| Options in Settings beyond what declared `settings` draw, in a desktop window or a browser tab | `settingsSections[]` with an `entry` | `ui` | settings-section |
| An editor for files of a type (a form, a diagram, a binary format), in a desktop window or a browser tab | `customEditors[]` with an `entry` and its `extensions` or `filenames`; `workspace-files:read`, and `workspace-files:write` to save | `ui` | editor |
| Tools agents call | `mcpTools[]`, served by the worker; `tools:contribute` | `worker` | mcp-tools |
| Work that needs a browser and no window (text measurement, layout, drawing a picture), called by the worker | `hiddenPages[]` with an `entry`; the worker calls `studio.hiddenPage(id).call` (the `api-main` topic) | `worker` | — |
| Checks on what agents and BuildDog do (tool calls, prompts, launches, saves) | `hooks[]`, served by the worker (`registerHooks`) | `worker` | hook-guard |
| Turning dictation into text with a speech server or model | `speechProviders[]`, served by the worker (`registerMethods`) | `worker` | speech-provider |
| A skill every agent on the machine can use | `skills[]`, a folder holding a `SKILL.md` | `declarative` | agent-kit |
| An MCP server of your own (a local command, or a hosted URL) for every agent | `mcpServers[]` | `declarative` | agent-kit |
| A few lines for agents that start in a project holding a given file | `agentContext[]`, a Markdown file and the path to look for | `declarative` | — |
| Work with no window open, Node, or a service only the worker has | `main` | `worker` | chat-companion |

The phone draws a surface with its own controls, except for `Chart`, `Stat`,
`Sparkline` and `Steps`, which it does not draw yet (the `components` topic).

A panel or a door is a surface unless it must own its pixels. A frame (an
html panel, an html door, a settings section, a custom editor) runs the
extension's code in a window: a desktop window and a browser tab draw it, and
the phone draws doors and no other frame. A door that lists its own
navigation says `"sidebar": true`, and its list stands in the sidebar where
the chats are listed while it is open, as Settings lists its pages. A frame
door sets it with `studio.nav` (the `api-renderer` topic), and a surface door
keeps it in its model at `/nav` (the `panels` topic).

A command's context tells the worker how it ran (`where`), the workspace, and
what the menu was opened on: `filePaths`
(`ExtensionCommandContext`). A top bar item has no drawing of its own: BuildDog
draws the button from its `title` and `icon`, and it runs a command or opens a
door. A cluster of controls belongs in a door.

## One door across machines

An extension is installed on a server, and the same extension may be on
several of the person's machines: a desktop, another desktop that is paired
with it, a WSL distribution or an SSH machine. Every client (the desktop
window, a browser tab and the phone) shows one door for each extension, merged
from every machine that the client reaches and that has the extension. The
client keeps one surface session for each of those servers and draws one door
from them. Your worker takes no part in this. It never reaches another
machine, and it does not need to know that its door is merged.

A surface door says what merges with `merge` in extension.json:

```json
"doors": [{
  "id": "board",
  "title": "Board",
  "ui": "surface",
  "sidebar": true,
  "merge": { "lists": ["/lanes/*", "/projects"], "sum": ["/view/counts/*"], "rows": ["*"] }
}]
```

Each path is a JSON Pointer into the door's data. Only its last segment may be
`*`, which stands for any one key, so `/lanes/*` names `/lanes/todo`,
`/lanes/doing` and every other lane.

- A path in `lists` names a list that a template draws with
  `each(path, key, …)`, outside the items of any other joined list.
- A path in `sum` names a number that is bound directly to a prop, such as a
  Lane's `count`, or to a Text's `text`.
- `rows` names the ids of the sidebar rows that belong to the whole door, such
  as an "All projects" row whose id is `*`. Every other row belongs to the
  machine that lists it.

The validator refuses `merge` on a frame door (`"ui": "html"`), because a
client cannot merge a frame. It also refuses a `merge` that names no path,
because that says nothing and is most likely a typo.

BuildDog reads `merge` from 0.14.0, so an extension whose door declares it
asks for `"engines": { "studio": ">=0.14.0" }`. An older BuildDog refuses the
extension by name rather than drawing the door half-understood.

### How a client draws a merged door

- The layout comes from the lead server. That is the client's own machine when
  it has the extension, and otherwise the first machine that answers.
- A joined list holds the items of every server. Each item is drawn against
  its own server's data and its own `/view`, and a press inside an item goes
  to that item's server.
- A press outside every joined item belongs to the whole door, such as a
  button in a toolbar or a switch, and it goes to every server. Each server
  acts on its own records only.
- A Dialog or a Drawer is drawn from the server whose item was pressed last,
  or whose sidebar row was chosen, and otherwise from the lead. A press inside
  it goes to that server. Closing it closes it on every server.
- A control outside every joined item, such as a text field or a switch, shows
  the value of the server that changed it last. So when one server empties a
  field after it made a record, the field shows empty. A control that only
  writes its value to `/view`, with no action of its own, such as a text field
  bound to `/view/draft`, holds one value on every server: the client writes
  the newest value on the others too, so a condition or an action's context
  that reads it reads the same words everywhere.
- A Board's move goes to the card's server, and the card stays on that
  server. A card cannot move to another machine.
- A value that is bound to a sum path is added up across the servers.
- The door's sidebar list at `/nav` is joined. A row whose id is in `rows`
  belongs to the whole door, such as "All projects", and it is shown once.
  Every other row is grouped under its machine's name, even when another
  machine lists a row with the same id, because two machines' projects are
  different records even at the same path. Choosing one machine's row shows
  that machine's surface alone.
- The client owns the row that is chosen, and keeps every server on it. A
  server that opens on the row that it remembers is sent the chosen row
  instead, and its items are left out until it is there. When the server that
  the person acted on last moves to one of its own rows, as after it made a
  new feature and shows its project, the door follows it.
- When two machines' items in a joined list say the same words, such as two
  "Add to app" buttons, each names its machine.
- A server whose layout differs from the lead's is left out, for example while
  the machines are part way through an update, and the client writes the
  reason to its diagnostics log.
- A server that is away keeps its last items, drawn dimmed, until it is back.

A surface door that declares no `merge` is still one door. Its sidebar lists
each machine's rows under the machine's name, and choosing a row draws that
machine's surface. A frame door is the extension's own page, which a client
cannot merge, so each machine's frame door is a door of its own, unless its
worker sets its list (`"sidebarFromWorker": true`, in the `api-renderer`
topic).

### What this asks of a door

- Keep the layout the same on every machine. Put nothing that belongs to one
  machine in it, such as a folder, a host name or a count. Put that in the
  data instead, because a server whose layout differs is left out.
- Keep each item's own actions inside the item, so that a press reaches the
  machine that holds the record. A card's buttons and its menu belong inside
  the card that `each` draws.
- When the person chooses where something is made, draw the choices as a
  joined list. A Button for each project, drawn by `each('/projects', 'value', …)`,
  sends the press to the server that holds the chosen project, and that server
  makes the new record. A Select or a field's Enter outside every joined item
  would send the press to every server, and each of them would make one.
- Do not rely on an item's id being unique across machines. Two machines may
  each have a task `t1`. The client tags each item's key with its server, so
  that the two never meet, and your worker only ever sees its own ids.
- Write a value that is added up as a number on its own, bound directly to the
  prop. A count inside a sentence, such as "3 tasks", cannot be added up.

A board in the style of Sprint Engine puts these together. Each lane is a list
of its own at `/lanes/<lane>`, each viewer's counts are at
`/view/counts/<lane>`, the sidebar's list at `/nav` holds "All projects" and
then the projects, and a button for each project at `/projects` adds a new
task there:

```ts
const card = () => BoardCard({ cardId: bind('id'), title: bind('title'), draggable: true })

const lane = (key: string, title: string) =>
  Lane({ laneId: key, title, count: bind(`/view/counts/${key}`), children: each(`/lanes/${key}`, 'id', card()) })

const layout = Stack({
  children: [
    Input({ label: 'Add a task', labelHidden: true, value: bind('/view/draft') }),
    Row({
      gap: 'sm',
      wrap: true,
      children: each(
        '/projects',
        'value',
        Button({
          text: bind('label'),
          variant: 'outline',
          onPress: action('task.create', { context: { project: bind('value'), title: bind('/view/draft') } }),
        }),
      ),
    }),
    Board({
      label: 'Tasks',
      onMove: action('task.move'),
      children: [lane('todo', 'To do'), lane('doing', 'Doing'), lane('done', 'Done')],
    }),
  ],
})
```

With `"merge": { "lists": ["/lanes/*", "/projects"], "sum": ["/view/counts/*"] }`,
each lane shows the tasks of every machine, and its count is the sum of every
machine's count. There is a button for the projects of every machine, and a
new task is made on the machine that holds its project. A move stays on the machine
that holds the card. Every machine lists "All projects" in `/nav` with the same
id and label, so it is shown once, and each machine's own projects are listed
under the machine's name.

## What the code reaches

The worker reaches BuildDog's services; a surface panel reaches them through
its worker, in an action's handler. A frame of the frame kind asks with
`studio.host.call`.

| The idea needs… | API | Permission |
| --- | --- | --- |
| Tell the person something went wrong | worker: `studio.notify({ severity, title, target })` (Settings ▸ Log, and a toast for an `error`; `target` opens your door) | — |
| Answer a press in a panel | panel: return from the handler, or `edit.refuse(sentence)`, which the viewer shows | — |
| Show the person one of your panels, with an argument | worker: `studio.openPanel({ panel, workspaceId, args })` | — |
| Go to a place in a chat, or put a quote in its message box | `call('openChat', { id, item })`, `call('quoteInChat', { id, text })` on a press; a door names `workspaceId` too | — |
| Open a chat or a file from a panel or a door | `call('openChat', { id, workspaceId })`, `call('openFile', { path, line, workspaceId })` on a press; a panel may leave `workspaceId` out for its own | — |
| Open a link from a panel | panel: `call('openUrl', { url })` on a press, or a `Link` with an `href` | — |
| Token usage and cost across agent sessions | worker: `getUsageService(studio)` | `usage:read` |
| A pull request's state, checks and merge, without asking GitHub yourself | worker: `getPullRequestService(studio)` | `pull-requests:read` |
| Reading the person's own chats (standups, prompt coaching) | worker: `getActivityService(studio)` | `conversation:read` (broad) |
| What an agent did in any chat, live or from history (a timeline) | worker: `getActivityService(studio).followSteps` | `conversation:read` (broad) |
| An agent doing work in a chat | worker: `getConversationService(studio)` | `conversation:own` (or `:read`) |
| Ask a model one question (summary, digest, JSON), no chat | worker: `getTextGenerationService(studio).generate` | `agents:generate` |
| A background agent returning validated JSON | worker: `getCompanionAgentsService(studio)`, `runStructured({ tools: 'none' })` | `agents:companion` |
| An agent that runs on a schedule | worker: `getScheduledAgentsService(studio)` (`tag`, `onRun` to trace runs) | `schedules:own` |
| Calling an API with a key | worker: `getSecretsService(studio).fetchWithSecret` | `secrets:own` |
| Calling GitHub as the person | worker: `getGitHubService(studio).request`, `.graphql` (read-only) and `.download` (logs) | `github:api` |
| The workspaces, and a workspace's branch and GitHub remote | worker: `WorkspaceContextToken`, `getWorkspaceGitInfo(workspaceId)` | `workspace:read` |
| Saving data | worker: `getModuleStorage(studio)` (`list({ prefix })`, `getMany`, `watch`), `studio.getModuleDataDir()` past 1 MB | `storage:own` |
| Settings values | worker: `getModuleAppState`, `watchModuleAppState` | `settings:own` |
| Files inside the extension (WASM, data) | worker: `studio.getAssetPath('src/data.json')` | — |
| A DOM for the worker: a canvas, text measurement, a picture for an agent | worker: `studio.hiddenPage(id).call(method, params)`, served by the page's `studio.serve` | — |
| A frame asking the worker | worker `studio.registerMethods<Contract>({ … })`, frame `studio.methods<Contract>().read` and `.operate`; the worker pushes with `studio.emit`, and the frame hears it with `studio.on('push', …)` | — |
| What a frame asks BuildDog for itself (files, a drafted chat, a toast) | frame: the host methods of the `api-renderer` topic | as that topic's table says |

The details are in the `panels`, `api-main`, `conversations`, `brokers` and
`api-renderer` topics.

## Agents are chats

BuildDog drives agents as chats. An extension starts, prompts, watches and stops
its **own** chats through `getConversationService(studio)` in the worker, or
opens one for the person with `chat.draft` from a frame (a draft: the person
reads and sends it). It never drives the person's own chats
or another extension's; reading the person's chats is the separate, read-only
`getActivityService(studio)` behind the broad `conversation:read` (the
`api-main` topic). A question with one answer (a summary, a digest, a
classification) needs no chat at all: `getTextGenerationService(studio)`. Read
what an agent answered with `chats.reply(ref)`, never by joining streamed
text deltas. There is no API to spawn a terminal agent, run a CLI in a
pane, or inject into another session — do not look for one, and do not shell
out to an agent CLI from the worker to get around it. See the
`conversations` topic.

## Ask the host first

Before relying on a capability, ask: in the worker, `studio.supports('surface-panels')`,
`'conversations'`, `'secrets'`, `'github'`, `'storage'`, `'mcp-tools'`,
`'pull-requests'`, …; in a frame, `studio.host.has(method)` (`'chat.draft'`,
`'tabs.focus'`, …). A host without it answers `false`; degrade with a message
instead of throwing. A BuildDog with surface-panels always has storage, so a
panel's worker need not ask. Ask `supports('storage')` only in a worker that
must also run where storage is missing.
