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

## What the code reaches

The worker reaches BuildDog's services; a surface panel reaches them through
its worker, in an action's handler. A frame of the frame kind asks with
`studio.host.call`.

| The idea needs… | API | Permission |
| --- | --- | --- |
| Tell the person something went wrong | worker: `studio.notify({ severity, title, target })` (Settings ▸ Log, and a toast for an `error`; `target` opens your door) | — |
| Answer a press in a panel | panel: return from the handler, or `edit.refuse(sentence)`, which the viewer shows | — |
| Show the person one of your panels, with an argument | worker: `studio.openPanel({ panel, workspaceId, args })` | — |
| Open a chat or a file from a panel or a door | `call('openChat', { id, workspaceId })`, `call('openFile', { path, line, workspaceId })` on a press; a panel may leave `workspaceId` out for its own | — |
| Open a link from a panel | panel: `call('openUrl', { url })` on a press, or a `Link` with an `href` | — |
| Token usage and cost across agent sessions | worker: `getUsageService(studio)` | `usage:read` |
| A pull request's state, checks and merge, without asking GitHub yourself | worker: `getPullRequestService(studio)` | `pull-requests:read` |
| Reading the person's own chats (standups, prompt coaching) | worker: `getActivityService(studio)` | `conversation:read` (broad) |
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
