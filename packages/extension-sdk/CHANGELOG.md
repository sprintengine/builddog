# Changelog

## 0.17.0

### Charts on one scale (catalogue 11)

The catalogue's id is now `builddog/catalog/11`. A surface written for an older
catalogue is still drawn, since catalogue 11 only adds to them. A client that
knows only an older catalogue refuses a surface written for 11 with a sentence,
so an extension that is built with this SDK and draws a surface asks for
`engines.studio` `>=0.17.0`.

- `Chart` takes a `scaleGroup`. The charts of a panel that name the same group,
  with the same `unit`, are drawn on one value scale, so that they can be
  compared by eye. In a door that is joined across machines, the group takes in
  every machine's charts.

## 0.15.0

### What the agent did in a chat

- `getActivityService(studio)` reads the steps of any chat on this machine,
  with the `conversation:read` permission that it already takes. A step is the
  agent's words and the tool calls that followed them. `steps(ref, options)`
  reads a page of the chat's history, `followSteps(ref, options, onFrame)`
  sends a snapshot and then what changes, and `stepDetail(ref, callId)` reads
  one call's input and output. Beside the steps come the person's messages, the
  sub-agents as lanes, and how each turn ended. Check
  `studio.supports('activity-steps')`. The guide's `api-main` topic, section
  "Usage, usage limits and activity", describes them.
- `ModuleActivityErrorCode` has `not_found`.
- The testing kit's `services.activity` has `setSteps`, `changeSteps` and
  `setStepDetail`.

### A chat that moves to another machine

- `ModuleConversationEventType` has `chat_transferred`: the chat went to another
  machine, is on its way there, or stayed after all. Its payload has `state`
  (`moving`, `moved` or `stayed`) and `to`, which names the machine.

### Progress on a row of a door's sidebar list

- A row of a door's list may have a `progress`, `{ done, inReview?,
inProgress?, remaining? }`. The window and the phone draw it as a bar, with
  the share that is done, in place of the row's `detail`. In a door that is
  joined across machines, a row of the whole door shows every machine's counts
  together. An older BuildDog ignores `progress` and draws `detail`, so keep
  both. The new type is `ExtensionDoorNavProgress`.

### Boards as lists, drawers beside the panel, and a box for a password (catalogue 9)

The catalogue's id is now `builddog/catalog/9`. A surface written for
`builddog/catalog/8` is still drawn, since catalogue 9 only adds to it. A
client that knows only catalogue 8 refuses a surface written for 9 with a
sentence, so an extension that is built with this SDK and draws a surface asks
for `engines.studio` `>=0.15.0`.

- `Board` takes a `layout`, `lanes` (the default) or `list`. A list draws the
  lanes as groups that fold, one under the other, with each card as a row. The
  cards, their menus and `onMove` are the same in both, and `layout` may be
  bound, so a viewer can switch.
- `Lane` takes `defaultOpen`: whether its group starts open in a list.
- `Drawer` takes a `placement`, `over` (the default) or `beside`. A drawer
  placed beside is a column next to the panel's content, which stays in use. It
  is drawn over the panel where there is no room for both, and on a phone.
- `SecretField` takes a password or an API key and saves it into the
  extension's own secrets, for the sites that it names. BuildDog draws the line
  that says where the value goes and sends the value apart from every action.
  The panel's `onSaved` hears only that it was saved.
- `PanelControls` has `saveSecret(target)`, which saves in a SecretField as the
  person does.
- An `Input` of type `password` and `getSecretsService(studio).set` work as
  they did. The guide's `brokers` topic no longer shows a key that passes
  through the extension's code.

### How long an agent waits for a tool

- `McpConnectionMetadata` has an optional `toolTimeoutMs`: how long the calling
  agent holds a tool call open, where BuildDog set that limit. A tool that
  waits can answer inside it.

### A timeline of work, with its branches (catalogue 10)

The catalogue's id is now `builddog/catalog/10`. A surface written for an older
catalogue is still drawn, since catalogue 10 only adds to them. A client that
knows only an older catalogue refuses a surface written for 10 with a sentence,
so an extension that is built with this SDK and draws a surface asks for
`engines.studio` `>=0.15.0`.

- `Timeline` shows what was done, in order: steps, notes from outside, and
  branches of work that leave the main line and come back. It is drawn as a
  list or, where there is room, as a graph with its branches in columns, and as
  a list on a phone. It holds up to 2000 items, and reports the selected item
  as `{ key }`. With `follow` it opens at its newest item and stays there as
  items arrive, until the viewer scrolls away.
- The type of its items is `TimelineItem`, exported beside `TreeItem`.
- `openChat` takes an `item`: a step, a call, a message, a turn or a lane, by
  the id that the activity service gives it. The chat scrolls to it and lights
  it, and opens or loads what hides it.
- `quoteInChat` puts a text of at most 8,000 characters in a chat's message box
  as a quote. The person adds to it and sends it.
- The testing kit records them: `openedChats` has the `item`, and `chatQuotes`
  has the quotes.

### A place in a chat, and a quote, from a frame

- `tabs.focus` takes an `item` for a chat, and then also answers `found`.
- `chat.quote` puts a quote in a chat's message box, and answers `{ quoted }`.
  Check `studio.host.has('chat.quote')`.
- Both need the person's press, and neither needs a permission. The testing
  kit's fake frame host records them in `focusedTabs` and `chatQuotes`.

### A panel hears of a viewer that leaves

- `definePanel` takes `leave(viewer)`, called once when a viewer closes the
  panel or its connection ends, after `panel.viewers()` stopped listing it. A
  worker that polled `viewers()` to learn this can stop.
- `SurfacePanelViewer` is the type of a viewer that `viewers()` lists.

### A panel knows which chat it was opened beside

- `view(opening)` is handed `agentId`, the agent whose chat was in front when
  the viewer opened the panel, in the window, a browser tab and the phone. The
  viewers that `viewers()` and `leave` give have it as well. It is absent when
  no chat was in front, and from an older BuildDog.
- In the testing kit, `openSurface` takes an `agentId`.

### A rail icon in the app's own ink

- A door's `railIcon` that is drawn in one colour, with a `fill` on its
  `<svg>`, is shown in the ink of BuildDog's own rail glyphs, so it fits every
  theme. An icon with more colours is shown in the colours that it holds, as
  before.

### The layout that a scheduled agent's runs open with

- `ScheduledAgent` and `ScheduledAgentDraft` have an optional
  `layoutTemplate`: the layout template that each run's chat opens with,
  which the person picks in the app. It is `{ id, layout }`, where `layout` is
  a `ChatLayoutRow` of strips and their tools. Absent or null, the chat opens
  on its conversation alone. An `update` whose draft leaves it out keeps the
  one that the scheduled agent has. The new types are `ChatLayoutRow`,
  `ChatLayoutStrip`, `ChatLayoutTool`, `ChatLayoutDock` and
  `ScheduledAgentLayoutTemplate`.

### One frame door across machines

- A frame door (`"ui": "html"`) with `"sidebar": true` may say
  `"sidebarFromWorker": true`. Its worker then sets the door's sidebar list
  with `studio.setDoorNav(door, nav)`, in the shape that a page hands
  `studio.nav.set`, and the page no longer does. BuildDog keeps the last list
  for each door and sends it to every client, so a client lists the door's
  rows without loading its page. A client shows one door for the extension,
  whichever machines have it, and joins every machine's list, with each
  machine's rows under the machine's name. Choosing a row draws that
  machine's page and tells it `nav.select`. A page that calls `studio.nav.set`
  with `selected`, or `studio.nav.select`, says which row it shows, and the
  client follows it. The guide's `api-renderer` topic, section "One door
  across machines: the list from the worker", describes it.
- `sidebarFromWorker` is read from BuildDog 0.15.0, so
  `BUILDDOG_EXTENSION_VERSION` is now `0.15.0`, and an extension that declares
  it asks for `engines.studio` `>=0.15.0`.
- The fake main host (`createFakeMainHost`) checks `setDoorNav` as BuildDog
  does, and keeps each door's last list in `doorNavs`.

### What a sub-agent asked

- A chat's events may hold `subagent_answered`: what a sub-agent of the chat
  asked, with what the person answered. A reader that does not know it can skip
  it.

## 0.14.0

### One door across machines

- A surface door may say how a client merges it when the extension is
  installed on several of the person's machines. Its `merge` field names the
  lists whose items the client joins from every server (`lists`) and the
  numbers that it adds up across them (`sum`), each as a JSON Pointer whose
  last segment may be `*`. Every client shows one door for each extension: the
  layout comes from the client's own machine when it has the extension, a
  press inside a joined item goes to that item's server, and a press outside
  every joined item goes to every server. The guide's `surfaces` topic,
  section "One door across machines", describes it.
- `merge` is read from BuildDog 0.14.0, so `BUILDDOG_EXTENSION_VERSION` is
  now `0.14.0`, and an extension that declares it asks for
  `engines.studio` `>=0.14.0`.
- `readDoorMerge`, `doorMergePathProblem` and `doorMergePathMatches` read
  and check a door's `merge`.

## 0.13.0

### Usage-limit providers

- An extension may tell BuildDog how much of a plan or budget the person's
  agents have used, when their CLI cannot say: an agent on a key through an
  organisation's gateway has no subscription limits to report.
  `contributes.usageLimitsProviders` names the worker method that answers the
  reading, and the runtimes that it covers, under the new `limits:provide`
  permission. BuildDog calls the method on a timer and draws what it answers
  wherever a subscription's limits are drawn.
- `usageLimitsProviderMethods` registers the method, and
  `usageLimitsReadResultProblem` says why BuildDog would refuse a reading.
  The `usage-limits-providers` guide topic describes the call.

The SDK now has the version of the BuildDog that carries it, so `0.13.0` is
the SDK in BuildDog 0.13.0, and a nightly's SDK has the nightly's version.
The `4.0.0-beta` numbers below were the SDK's own.

### The door and panel templates are surfaces

- The `door` template is a surface door (`"ui": "surface"`), which its
  worker defines with `definePanel` and hands to `studio.registerPanels`.
  Every BuildDog client draws it with its own controls, the phone included.
  It still lists the open workspaces in the sidebar and shows where the
  picked one lives, and it keeps the list right by hearing the
  `workspace.created`, `workspace.removed` and `workspace.changed` events.
  Its tier is `worker`, and it asks for `workspace:read` alone.
- The `panel` template is a surface panel: a list of notes for each
  workspace, kept with `storage:own`, that every viewer shares, and a box for
  the note that each viewer writes. It used to draw its own page in a frame,
  which the phone does not show, and kept one note in the extension's
  Settings values.
- Both have tests that open them in the headless viewer, and `check`
  scenarios. A frame is still there when an extension must own its pixels:
  the `blank` and `chat-companion` templates draw a panel in one, the
  `editor` template a custom editor, and the `top-bar-item` template a door.

### A door drawn with BuildDog's own controls

- A door may say `"ui": "surface"` and name no `entry`. The worker defines it
  with `definePanel` under the door's id and hands it to
  `studio.registerPanels`, as it does a surface panel. BuildDog draws it full
  window with the same controls in the desktop window, a paired window, a
  browser tab and natively on the phone, with no frame and no web view. A
  door is in no workspace, so its model's workspace is `null`. No panel of the
  extension may share a surface door's id.
- A surface door with `"sidebar": true` keeps its list in its model at
  `/nav`, in the shape that `studio.nav.set` takes. A press on a row selects
  it at once at `/view/nav/selected` and reaches the worker as the action
  `nav.select` with `{ id }`. The "New …" row sends `nav.create`, and a row's
  menu sends `nav.menu` with `{ id, action }`. A door that does not handle
  `nav.select` still selects the row.
- The testing kit's `openSurface` opens a surface door in no workspace, and
  its viewer reads the list with `nav()` and acts on it with `selectNavRow`,
  `pressNavCreate` and `chooseNavMenu`. `check` and `extension.dev.panel`
  open surface doors as they open surface panels.
- `openChat` and `openFile` take a `workspaceId`. A door names it, since a
  door is in no workspace, and its press leaves the door and opens the chat or
  the file in that workspace. A panel may leave it out for its own workspace,
  or name another of the machine. On the phone a chat opens in the phone's own
  chat screen, and a file does not open: the phone says that files open on the
  desktop. The headless viewer's `openedChats` lists `{ id, workspaceId }`.

### A door's list in the sidebar

- A door may say `"sidebar": true`. While it is open, the sidebar at the
  window's left, where the chats are listed, then shows the door's own
  navigation, as Settings lists its pages there, under a row back to the
  chats. BuildDog hands the sidebar over as soon as the door opens, with the
  list that the door set last, which the window keeps while it is open.
- In such a door, `studio.nav.set({ items, selected?, create? })` hands over
  the list, and `studio.nav.select(id)` marks a row, or none with `null`. A row
  is `{ id, label, detail?, section?, menu? }`: rows that share a `section` are
  drawn under its name, and `menu` is the row's right-click menu, of
  `{ id, label, danger? }`. `create` is a row at the top, such as "New board".
- `studio.on('nav.select', …)`, `studio.on('nav.create', …)` and
  `studio.on('nav.menu', …)` hear a row pressed (which selects it), the
  `create` row, and an item of a row's menu (`{ id, action }`). What the
  person did while the door was still loading is heard by its first listener.
- They are the frame methods `nav.set` and `nav.select`, which ask
  `extension:read` of whoever opened the door and no permission of the
  extension. A list holds at most 1,000 rows and 256 KiB; `doorNavProblem`,
  `doorNavSelectProblem`, the `DOOR_NAV_*` limits and the
  `ExtensionDoorNav*` types are exported. The testing kit's frame host keeps
  each door's list (`nav`) and plays the person's part (`selectNavRow`,
  `pressNavCreate`, `chooseNavMenu`).
- The `door` template is a door with a sidebar: it lists the open workspaces
  there.
- The guide now says where frames are drawn as it is: a desktop window and a
  browser tab draw every frame, and the phone draws doors and no other frame.
  It used to say both that frames run only in the desktop's own window and
  that a browser tab draws them.

### Opening a link from a frame

- A frame can open a web address in the person's browser with
  `studio.host.call('links.open', { url })`, which answers `{ opened }`. It
  takes `https:` and `http:` addresses alone, and refuses any other with
  `invalid_params`. It asks `extension:read` of whoever opened the surface
  and no permission of the extension.
- It works only just after the person pressed something in the frame, as
  `tabs.focus` does, and is refused `not_permitted` otherwise. BuildDog
  asks the person before it opens the address, as it does for a surface
  panel's link, unless they chose "Always allow" for that host. `opened` is
  false when they said no.
- The testing kit's frame host records each address in `openedLinks`, and
  `grantGesture()` admits one `links.open` as it admits one `tabs.focus`.

### Hidden pages

- `contributes.hiddenPages` lets a worker extension run code that needs a
  browser's DOM, such as a canvas, text measurement or layout, in a page that
  nobody sees. Each entry has an `id` and an `entry`, which is loaded as a
  frame's entry is. It needs the worker tier, and an extension may declare
  four.
- The entry's `mount(root, studio)` registers its methods with
  `studio.serve({ [method]: async (params) => result })`. The worker calls
  them with `studio.hiddenPage(id).call(method, params, { timeoutMs })`.
- BuildDog starts a page on the worker's first call, keeps it while the
  worker runs, starts it again after a crash, and stops it when the worker
  stops or the extension is switched off or removed. A call and its answer
  may each carry 16 MiB. A call waits 30 s by default and at most 10 minutes.
  A failed call rejects with a `code`: `unavailable`, `not_declared`,
  `unknown_method`, `invalid_params`, `too_large`, `timeout` or `failed`.
- The page is sandboxed as a frame is: an opaque origin, no network, no
  storage and no access to BuildDog's windows. It runs only where the desktop
  app runs the worker's server, and `studio.supports('hiddenPages')` is false
  everywhere else.
- `validate` and `check` refuse a hidden page whose entry is missing or does
  not export `mount`. `mountHiddenPage` in `@builddog/extension-sdk/testing`
  mounts an entry in a test, and `createFakeMainHost({ hiddenPages })` hands
  it to the worker under test. The types (`HiddenPageHandle`,
  `HiddenPageStudio`, `HiddenPageError` and the rest), the limits and
  `ExtensionHiddenPageContribution` are exported.
- An MCP tool's answer may hold an `image` item (base64 `data` and its
  `mimeType`), and it reaches the agent as it is. The guide now says so.

### A door's glyph on the app rail

- A door may name a `railIcon`: the path of an SVG image in the extension,
  of at most 32 KiB. BuildDog then shows that image, in the colours that it
  holds, as a glyph on the app rail at the window's left edge, below its own
  glyphs, and clicking it opens the door. The door's `title` is the glyph's
  tooltip and accessible name. The image is drawn as a picture, so its
  scripts, event handlers and links do nothing.
- Every door that names one shows, with no setting and no limit, ordered by
  the extension's name and then by the door's place in `doors`. The rail
  scrolls when they do not fit. It shows in a desktop window, a paired window
  and a browser tab. The phone has no app rail.
- `validate` and `check` refuse a `railIcon` that is missing, is larger than
  32 KiB or is not an SVG image, and BuildDog refuses the same when it
  installs the extension. `railIconProblem`, `DOOR_RAIL_ICON_MAX_BYTES` and
  the `ExtensionDoorContribution` type are exported.

### Canvas is an extension

- BuildDog no longer has a built-in Canvas, so its `canvas` tools are gone
  from BuildDog's MCP server, and an extension may name its own tools
  `canvas_*`. The `panel.canvas.toggle` action is gone from the actions that a
  command may run.

### Finding a BuildDog server in WSL

- On Linux, `dev` and `shot` now also search the data folders of a BuildDog
  server, `~/.local/share/builddog/data` and `data-<profile>` beside it. So a
  terminal in a WSL distribution reaches the server that the Windows app runs
  there with no `--data-dir`. When more than one folder names a running
  BuildDog, the newest one whose socket answers is used.
- `studio_unavailable` keeps its code. Its message now says that no running
  BuildDog was found and lists each folder that was tried, with the reason
  that it could not be used, and `data.tried` holds the same folders.

## 4.0.0-beta.1

### Speech providers

- `contributes.speechProviders` lets a worker extension turn dictation into
  text. Each entry has an `id`, a `name`, the worker method that answers
  `transcribe`, an optional `polish` method and an optional list of
  `languages`. It needs the new `speech:provide` permission, which only the
  worker tier may hold.
- BuildDog calls `transcribe` with the path of a WAV file of 16 kHz, mono,
  16-bit PCM, and with the language and the person's vocabulary when it has
  them, and takes back `{ text, cleaned? }`. It calls `polish` with
  `{ text, before?, after?, vocabulary? }` and takes back `{ text }`. These
  methods are BuildDog's own to call: a window, a device or another app is
  refused them.
- `speechProviderMethods` builds the registrations for both methods, and
  `parseSpeechTranscribeParams`, `parseSpeechPolishParams`, the result checks
  and the constants (`SPEECH_AUDIO_FORMAT`, `SPEECH_TRANSCRIBE_TIMEOUT_MS`,
  `SPEECH_POLISH_TIMEOUT_MS` and the limits) are exported.
- The `speech-providers` guide topic describes the contract, and the
  `speech-provider` template starts a project from a worker that sends each
  recording to a speech server whose address the person sets in Settings.
- `inspect` lists each provider with its methods.

### A scheduled agent's pictures and files

- `ScheduledAgent.attachments` lists the pictures and files that a scheduled
  agent keeps, each as a `ScheduledAgentFile` with its name, kind, media type
  and size. The person adds them in the app. A module can read them but
  cannot add them, and an `update` from a module leaves them as they are.

### Agent context

- `contributes.agentContext` adds a section to the standing instructions of
  an agent that starts in a project holding a given file. Each entry names the
  `match` to look for in the project and the `path` of a Markdown file in the
  extension, of at most 4 KiB, in which `${match}` stands for the matched
  folder's absolute path. Terminal agents and chats both get it. It is a
  `declarative` contribution, with no permission and no approval prompt.
- `validate` and `check` refuse an entry whose file is missing or too large,
  and `inspect` lists each entry with what it matches.
- `agentContextFor` in `@builddog/extension-sdk/testing` answers the sections
  an agent starting in a folder would be given, and `agentContextSection`,
  `AGENT_CONTEXT_MATCH_TOKEN` and `AGENT_CONTEXT_FILE_MAX_BYTES` are exported.

### Themes

- `contributes.themes` lists colour themes, each an `id`, a `name` and the
  `path` of a JSON file that holds a `scheme` and `colors` in BuildDog's own
  colour names. It is a `content` contribution, so an extension with only
  themes installs without an approval prompt. The point was reserved before
  and is now open.
- `parseThemeFile`, `validateThemeFile` and `THEME_COLOR_VARIABLES` check a
  theme the way BuildDog does: only the names on the list, and each value a
  hex colour or `rgb()` or `rgba()` with numbers. `validate` and `pack`
  check every theme file that extension.json names.
- A theme may set `sideLines`, the colour of fine diagonal lines that
  BuildDog draws over the app rail and the chat list. A theme that leaves it
  out has no lines, as before.
- A sample, `examples/harbour-theme`, carries one dark theme.

### Removed: model providers from extensions

- BuildDog no longer reads `contributes.providers`. It used to add those
  OpenAI-compatible endpoints to chats as model providers, with a key that the
  person entered in Settings. Chats now run on agent runtimes only, and the
  app calls no model endpoint itself.
- A manifest that still declares `contributes.providers` validates, packs,
  installs and loads as before. The field is checked for its shape and then
  ignored: nothing is added to the model picker, no approval is asked for it,
  and `inspect` no longer lists `access.providers`.
- The validated manifest no longer carries `contributes.providers`, so
  `ExtensionContributions` has no `providers` member and the type
  `ExtensionProviderContribution` is gone.
- `providerEndpoint`, `providerOrigin` and `extensionProviderId` are no longer
  exported. `providerPathProblem` and `agentEndpointUrlProblem` stay.
- The permission `providers:read` is unchanged: it is about the agent runtimes
  that a chat can run on (`listChatRuntimes`), not about model providers.

### Surface panels

- A panel with `"ui": "surface"` has no `entry`: the worker defines it with
  `definePanel` from the new entry `@builddog/extension-sdk/surfaces`, with a
  typed builder for each component of the catalogue (or JSX for them,
  `jsxImportSource: "@builddog/extension-sdk/surfaces"`), and hands it to
  `studio.registerPanels`. Its data is a shared model for each workspace and a
  view for each viewer; a press is a named action that the worker handles
  and answers, applied or refused with a sentence. The worker may write a
  viewer's view at any time (`panel.view`, `panel.views`).
- `definePanel` takes `viewActions`: the handlers of actions that change only
  the viewer's own view, which a viewer that may only look can run too.
  Their model can be read and not written, and while one runs for such a
  viewer, every write to that workspace's shared model is refused.
- A panel's `openChat` brings the chat forward in the window where the person
  pressed, also when another machine runs the extension. When that window does
  not hold the chat, the panel says so in a sentence.
- The catalogue's functions gain `equals` and `includes`, which compare
  values on the client and change nothing.
- `openSurface` in `@builddog/extension-sdk/testing` opens one in a headless
  viewer that runs BuildDog's own surface reader, bundled in the package. The
  test window that `mountPanel` drew in is shared, as `PanelControls`.
  A viewer's action runs as its `invoker`, with the work that it sets going,
  and a call into BuildDog from that work after the action has answered is
  refused with `invocation_ended`, as BuildDog refuses it.
- `check` opens each surface panel once per scenario in `<panel id>.check.ts`
  beside the worker (`defineSurfaceCheck`).
- A new template, `surface-panel`, which `extension.create` starts from when
  no template is named.

### Panels are surfaces; a frame is desktop-only

- The components panel kind (`"ui": "components"`) is gone, with the
  `@builddog/extension-sdk/components` entry and its JSX runtime, the frame
  methods `atoms.read`, `atoms.write`, `assets.image` and
  `shell.openExternal`, `mountPanel`, `defineCheck` and `shot --scenario` in
  the testing kit and the CLI, and the `components` template. A panel that
  every client draws is a surface panel. The catalogue's types stay, as the
  `Surface*` types of `@builddog/extension-sdk/surfaces`.
- A panel with `"ui": "html"`, a door, a settings section and a custom editor
  draw in a frame in the desktop's own window only: a browser tab, a paired
  window and the phone do not show them. `validate` says so for each panel
  with `"ui": "html"`, and the `blank` and `panel` templates declare it.
- `shot` pictures a frame only; it refuses a surface panel, which has no frame
  to picture, and `dev watch --shot` takes no picture of an extension that has
  no frame.
- `test` compiles a test's JSX for the surfaces builders when the file
  imports `@builddog/extension-sdk/surfaces`, and for the classic `h()`
  otherwise.
- The guide teaches the surface panel first (the new `panels` topic), and the
  `components` topic is now the catalogue that a surface panel draws with.

### Breaking: a new name

- The package is `@builddog/extension-sdk`. It was `@sprintengine/extension-sdk`
  before BuildDog, a name that it was never published under on npm. Change the
  dependency in `package.json` and every import. The notes below this section
  were written before the rename, and every `@sprintengine/extension-sdk` in
  them is now `@builddog/extension-sdk`.
- The old name is gone, not kept. BuildDog's worker lends the app's copy of
  the SDK to an extension that imports `@builddog/extension-sdk`, and to no
  other name. `test` and `check` resolve `/surfaces` and `/testing` to the
  SDK's own files under that name only. In `check`, and in `test` when it runs
  without the project's own Vitest, code that imports the SDK without having
  it installed gets the CLI's own copy, as a worker in BuildDog does. The
  `/source` subpath is the exception, as it is in BuildDog. Under the
  project's own Vitest, only `/surfaces` and `/testing` are mapped, so any
  other import of the SDK resolves from the project's node_modules.
- The CLI is `builddog-extension`. The `sprintengine-extension` command is
  gone. New projects' npm scripts call `builddog-extension`, and a scaffolded
  project vendors `builddog-extension-sdk-<version>.tgz`.
- The exports that carried the old product name have new names, and the old
  names are removed. An extension that still uses one no longer compiles:

  | Old name                      | New name                     |
  | ----------------------------- | ---------------------------- |
  | `createFakeFrameStudio`       | `createFakeFrameHost`        |
  | `FakeFrameStudio`             | `FakeFrameHost`              |
  | `FakeFrameStudioOptions`      | `FakeFrameHostOptions`       |
  | `ExtensionMountStudio`        | `ExtensionMountContext`      |
  | `compareStudioVersions`       | `compareBuildDogVersions`    |
  | `STUDIO_EXTENSION_VERSION`    | `BUILDDOG_EXTENSION_VERSION` |
  | `SPRINTENGINE_FILE_DROP_MIME` | `FILE_DROP_MIME`             |

  The CLI's own `connectStudio`, `StudioTools` and `devStudioEvent` are now
  `connectBuildDog`, `BuildDogTools` and `devBuildDogEvent`.

- `FILE_DROP_MIME` is `application/x-builddog-file-drop`, the one drag type
  that `setFileDropData`, `hasFileDropData` and `readFileDropPayload` write
  and read. The `FILE_DROP_MIME_TYPES` list is gone.
- The commands that reach a running BuildDog read its discovery from
  `builddog-mcp-info.json` only. BuildDog writes no other discovery file.
- Unchanged for now: `engines.studio` in extension.json and `minimumStudio`
  in a catalogue keep their names until 5.0. So do the frame object's
  methods (`studio.on`, `studio.runCommand`), the fake frame host's `studio()`
  and `studioEvent()`, and the `studio` parameter that `mount` and `activate`
  are handed.

### BuildDog's folder is `~/.builddog`

- BuildDog's folder in the home is `~/.builddog`, and its data folder under
  the platform's application data is `BuildDog` (`builddog` on Linux). The old
  `~/.sprintengine` and `sprintengine-studio` folders are not read.
- The CLI's commands that reach a running BuildDog look in the data folder
  only. A new project's `keygen` script writes the key to `~/.builddog/keys/`,
  and its `check-toolchain` script looks for the extensions and keys folders
  there.
- `keygen --out` and `sign --key` take the path as given. They no longer send
  a path in `~/.builddog` to `~/.sprintengine`.

### The Extensions drawer is gone

- Extensions is one page, which draws every door's row itself.
  `registerSidebarNavEntry` is removed, along with its types
  `SidebarNavEntryRenderProps`, `SidebarNavEntryComponent` and
  `SidebarNavEntryDefinition`.

### Notifications go to the log

- The notification bell is gone. A `notify` row is filed in Settings ▸ Log of
  every open window, and an `error` also shows a toast with Open the log. The
  call, its flood bounds, `target` and the `notification` menu items are
  unchanged.

### Components panels

- A panel may declare `"ui": "components"`: its entry runs hidden and
  sandboxed and default-exports a component that renders a tree of Studio's
  components, which Studio checks and draws with its own controls, in light
  and dark, on the desktop window, a paired desktop and the web client.
  `ui` is `html` (the default, a frame that draws itself) or `components`.
- `@sprintengine/extension-sdk/components`, which Studio provides to a
  components panel and its JSX compiles against (`/jsx-runtime`): atoms
  (`atom`, `derived`, `read`, `set`, `update`; persisted per extension, per
  workspace or in its storage, with `version` and `migrate`; keyed memory
  atoms carried across a development folder's reload), `mount`, `setup(ctx)`,
  `host`, `env`, `ui`, `on`, `storage`, `settings`, `secrets` (has, set and
  delete: a value never reaches a panel), `worker` (`read`, `operate`, `on`),
  `shell.openExternal` behind a press on a still control, and the catalogue's
  components with their prop types. The catalogue, its limits and the tree
  check Studio runs are the same code (`components/catalog.ts`,
  `components/tree.ts`).
- The testing kit: `mountPanel` boots a panel as Studio does against the fake
  Studio and acts on it as the person would (`press`, `type`, `toggle`,
  `select`, `sort`, `selectRows`, `expand`, …), reading back what Studio
  would draw and store and what it would drop or refuse; `stored(value,
version)` seeds an older version's value. `sprintengine-extension test`
  compiles a panel's JSX for its module and resolves the components module
  and `/testing` to the SDK's own copies.
- `check` renders each components panel against the fake Studio, once per
  scenario of its `<entry>.check.ts` (`defineCheck`): a throw or a refused
  render fails it, a dropped prop or a refused call is a warning, and
  `--json` carries each scenario's tree. `dev watch --check` runs it after
  every save, and `shot` draws the tree with Studio's own renderer.
- A new template, `components` (a checklist kept per workspace, with its tests
  and check scenarios), the `components` guide topic, and a sample folder,
  `examples/components-sample/` (a counter, a form, a table with a tree, and
  a task board).

### Boards in the components catalogue (catalogue 5)

- `Board`, `Lane`, `LaneFoot` and `BoardCard` draw a task board with
  BuildDog's own lanes and cards. A `Board` needs a `label`, because it is a
  named region and its keyboard moves say where a card went. A `Lane` has an
  `id`, a `title`, and optionally a `count`, an `icon`, `emptyText` and
  `acceptsDrop`. A `LaneFoot` holds one control under the lane's cards. A
  `BoardCard` has an `id`, a `title`, and optionally a `description`,
  `selected`, `draggable` and `onPress`, and its children are its footer.
- A card with `draggable` moves by drag, or by Option and an arrow key (Alt
  off macOS), and the board's `onMove` hears one
  `{ cardId, fromLaneId, toLaneId, index }` for each move. A drag sends it on
  the drop, and each key press sends its own move at once. A held key moves
  the card once, not again for each repeat. A press on a card grants no
  gesture.
- Lane ids, and card ids across a board's lanes, must be unique. A board
  whose ids repeat is drawn as a placeholder, with a warning.
- BuildDog draws a moved card where the person put it until a render of the
  panel's has handled the move. The runtime numbers each move and reports the
  newest one handled on the Board, so the window never guesses from where a
  card is drawn. A handler should apply each move to fresh state with
  `update`, and find the card by its id in whichever lane holds it.
- `AgentIcon` draws a coding agent's mark, with the model in its tooltip.
  `Icon` draws a named glyph, with an optional `label` and `tone`.
  `StackedProgress` draws one bar of `done`, `inReview`, `inProgress` and
  `remaining` work. `Text` and `Heading` may hold `Icon` and `AgentIcon`.
- New icon names: `mockup`, `pull-request`, `pull-request-merged`,
  `pull-request-closed`, and the lifecycle glyphs from `lifecycle-todo` to
  `lifecycle-archived`.
- The testing kit's `move(card, { toLaneId?, index })` moves a card as the
  person would, and refuses what BuildDog would refuse. A move to where the
  card already is sends nothing, and a card has the role `button` only when
  it has an `onPress`.

### Menus, dialogs, drawers, moments and the agent picker (catalogue 6)

`ui.catalog` is now 6.

- `AgentPicker` is BuildDog's own agent and model picker, the one that the
  composer opens. A panel gives it `cli`, `model` and an optional `effort`,
  and hears `onChange({ cli, model?, effort? })`. It lists the chat runtimes
  that the panel's machine can start a chat on, and needs no permission: the
  window draws the list, and the panel hears only the choice that the person
  makes. Stars and recent models stay in BuildDog. A choice of another
  runtime carries no effort from the old one. A picker with no `onChange` is
  disabled.
- `Menu` and `MenuItem` draw BuildDog's menu. A Menu opens from the one
  `Button` or `IconButton` that it holds, whose own `onPress` is dropped with
  a warning. A Menu with no button is the context menu of the `BoardCard` or
  `ListItem` that holds it directly, opened by a right-click, Shift+F10 or the
  context menu key, and the card stays one control. A `MenuItem` has a
  `label`, and optionally an `icon`, `tone: 'danger'`, `disabled` and
  `onSelect`. A press on an item grants a gesture when it has stood still.
- `Dialog` draws BuildDog's modal over the panel, bounded by it. It has a
  `title`, body children, and up to two actions (`confirmLabel` with
  `onConfirm` and `confirmTone`, and `cancelLabel`). It is controlled by
  `open` and `onClose`, through the edit protocol, so a close that a render
  has not handled leaves it closed. Confirming does not close it. A panel
  cannot make a dialog that the person cannot leave: the close button and
  Escape are always there, so `onClose` is required, as a Drawer's is.
- `Drawer` draws BuildDog's drawer over the panel, bounded by it. Its title
  wraps, its children scroll, and `onClose` is required, because Escape, the
  scrim and the close button always close it. It is controlled like a Dialog.
- `DateTimeInput` takes a moment with the schedule editor's day and time
  fields. The value is an instant in milliseconds since 1970 UTC, or null,
  shown in the zone of the person's machine, and the fields set a day and a
  minute. The day is sent on Enter or blur, never per keystroke, and a clear
  button sends null. A moment outside `min` and `max` is brought to the nearer
  end when it is sent, with the bounds rounded inward to the whole minute.
- The tree check refuses a Menu with two buttons, a Menu with no button
  anywhere but directly in a card or a row, a card with two context menus,
  and a Dialog or Drawer inside a pressable row or a card.
- The testing kit gains `pick(picker, choice)` and a `chatRuntimes` option,
  `choose(menu, item)`, `dismiss(overlay)`, `confirm(dialog)` and
  `setDateTime(input, at)`. Each refuses what BuildDog's window would refuse.
  A closed menu's items and a closed overlay's body are not drawn, so `find`
  does not reach them.
- The components sample has a fifth panel, a planner, that uses all of them.

### The catalogue's data form (catalogue 7)

`ui.catalog` is now 7.

- Every component takes `visible`. A component with `visible={false}` is
  checked like any other, and then neither it nor what it holds is drawn.
- The catalogue is published as an A2UI 1.0 catalogue document,
  `@builddog/extension-sdk/components.catalog.json`, with the id
  `builddog/catalog/7`. It is written from the same table that checks a tree.
  In it, a component's text is `text`, its children are ids or one template,
  its callbacks are A2UI actions, and any prop may be bound to the data model.
  A Lane's and a BoardCard's `id` is `laneId` and `cardId` there, because
  A2UI keeps `id` for the component itself.
- The data form adds three functions that run only on the client and send
  nothing, `set(path, value)`, `toggle(path)` and `clear(path)`, and a
  required `key` on every template: a path, relative to the item, whose
  value identifies the item. A function that changes something (`set`,
  `toggle`, `clear`, `openUrl`) may be called only inside an action. `and`
  and `or` take at most 64 values, a `formatDate` pattern is at most 64
  characters, and a `regex` pattern is written out and kept to a subset that
  cannot run away: literals, escapes, character classes, anchors and
  quantifiers on one of these, with no groups and no `|`.
- The types gain `CommonProps` and the shapes of the data form
  (`SurfaceComponent`, `SurfaceTemplate`, `SurfaceAction` and the rest). The
  worker's side of the data form is not built yet.
- A Dialog's and a Drawer's `open` is the viewer's own data in the data
  form: it is required, bound to a path under `/view`, and their `onClose` is
  optional there. A Menu takes `open` and `onOpenChange`; in the data form its
  `open` is bound under `/view` too.
- The data form adds `openChat(id)` and `openFile(path, line?, column?)`,
  which bring a chat or a file of the surface's workspace to the front, and
  which only a press can run, as `openUrl`.
- The types gain the envelope between a worker and a viewer, `SurfaceDown`,
  `SurfaceUp` and `SurfaceMessage`. It carries the revision of the shared
  model and the viewer's action numbers beside the A2UI messages, and a
  viewer applies one envelope's messages all together or not at all.

### Charts, stats, sparklines and steps (catalogue 8)

The catalogue's id is now `builddog/catalog/8`. A surface written for
`builddog/catalog/7` is still drawn, since catalogue 8 only adds to it. A
client that knows only catalogue 7 refuses a surface written for 8 with a
sentence.

- `Chart` draws one to eight series over a list of records, as lines, areas or
  bars, stacked or not. BuildDog draws the axis, the legend and a readout under
  the pointer or the arrow keys, in the design system's chart colours. Each
  line ends in a marker of its own shape, and a screen reader reads a table of
  the same records.
- `Stat` is one figure with what it measures, its unit and how it changed.
  `Sparkline` is a small trend with no axis. `Steps` draws a run's stages, each
  in its state.
- Records that do not fit a chart's series draw it as a placeholder with a
  warning that names the record. `definePanel` refuses such records when the
  layout writes them as themselves.
- `check` says what each of them draws in a scenario's summary.

### Opening your own panel with an argument

- The worker's `studio.openPanel({ panel?, workspaceId?, args? })` shows one
  of the extension's own panels as a tab of a workspace's pane, and answers
  `{ revealed }`. An MCP tool passes its `context.metadata.workspaceId`, so
  the panel opens beside the agent that called it. It never brings a window
  forward or takes the keyboard. Check `supports('open-panel')`.
- `args` is JSON of at most 8 KiB (`PANEL_OPEN_ARGS_MAX_BYTES`). Each
  extension opens a burst of 4 panels, then one more every 10 seconds
  (`PANEL_OPEN_RATE_LIMIT`), and past that the call is refused with
  `rate_limited` and a `retryAfterMs`. It needs no new permission.
- A frame panel reads the argument as `studio.surface.args`, and a
  components panel reads it as `ctx.args`, an atom. Both hear a later one
  with `on('open')`, because one tab shows each panel. Each open hands the
  argument over once, so a panel that is drawn again later, or a restored
  tab, has none.
- BuildDog's `extension.open` tool takes `args` and `workspaceId` too, and
  opens in the calling agent's own workspace when it names none.
- The testing kit gains `panelOpens`, `revealPanels` and `onPanelOpen` on the
  fake main host, `open(args, { panel?, workspaceId? })` on the fake frame host, an `args`
  option for `mountPanel`, and `open(args)` on the mounted panel.

### Follow-ups to the panels and services

- The conversation service's `create` takes `effort`, one of the levels that
  the chat's CLI offers and its chat runs. An effort that the CLI does not
  offer, one that it runs only in a terminal (Codex's `max` and `ultra`), or
  any effort for a CLI that offers no levels, answers `invalid_input` and
  starts nothing. An `AgentPicker` offers only the levels that a chat runs,
  so its choice can be handed to `create` as it is. Every `send` to the chat
  runs at the effort that the chat keeps: the one that `create` was given, or
  the one that the person picked since. The testing kit's fake checks it
  against `FAKE_EFFORT_LEVELS`, the levels that a chat of Claude Code and of
  Codex runs, and `services.conversations.setEffortLevels(cli, levels)`
  changes a CLI's levels.
- `tabs.focus` takes `line` and `column` for `kind: 'file'`, both counted from
  1, and the file's editor puts the caret there, so a finding opens at its
  line rather than at the top of its file. The caret moves only if the file's
  editor shows within a few seconds, so a Markdown preview that is switched to
  its source later keeps the person's caret. Each is refused with
  `invalid_params` unless it is a whole number from 1, and so is a column
  without a line, or either one for a chat. The fake frame host checks them
  the same way and records them in `focusedTabs`.
- `tabs.focus` needs the person's press, as `shell.openExternal` does, because
  it moves them to another chat or file. A components panel spends the gesture
  that a press on a still control grants, and a frame that draws itself needs
  the person's own activation while it holds the keyboard. The window cannot
  see a press inside such a frame, so it admits one call there and then none
  for a second. A timer that fires within a few seconds of a press can still
  get one call a second through, and a call at any other time is refused with
  `not_permitted`. The `chat-companion` template no longer brings its new chat
  forward once the worker has started it, by which time the press may be gone:
  the chat joins the list, the person presses its row to open it, and a
  refusal is shown. The fake frame host spends a gesture for it too, so a test
  presses first or calls `grantGesture()`.
- `Dialog.onClose` is required, as `Drawer.onClose` is. A dialog always has
  its close button and Escape, so one without `onClose` is not drawn, and the
  tree check says so. BuildDog no longer hides such a dialog by itself until
  `open` changes. Give every Dialog an `onClose` that sets `open` to false.
- When a worker ends, BuildDog stops everything that it subscribed to, without
  asking the gate again. Before, the stops went through the gate, which
  refuses them once the extension's approval is gone or narrowed, so a revoked
  worker's usage-limit listener stayed for the rest of the run. Nothing
  changes for an extension.
- The testing kit's fake pull request service keeps BuildDog's read budget on
  the fake clock: thirty reads of GitHub in ten minutes and five waiting at
  once, with `limit_reached` past them. A `get` reuses what was read for a
  minute (an open pull request on no watch is read again after that), and
  answers an older reading rather than a refusal where it has one. A watch of
  a pull request that was not read yet spends a read, which waits in the same
  queue. Every watch on that pull request hears the read, and the read is
  given back when every watch on it stops first, or when five reads already
  wait and the watch's own poll reads it instead. A watch of a pull request
  that BuildDog read earlier starts from that reading, and then hears the one
  that its poll makes if the pull request moved. As in BuildDog, only an open
  pull request is polled, so one held as closed or merged keeps that reading.
  A pull request whose first read failed is not asked for again for ten minutes. A test that changed an
  unwatched pull request with `set` and read it back at once now moves the
  fake clock on a minute first. `pullRequests.asked` lists the reads, and
  `FAKE_PULL_REQUEST_LIMITS` holds the numbers.
- The fake `usageLimits.onChanged` tells a listener only when what the limits
  say moved, as BuildDog does, and not when a reading changed only in when it
  was observed.

### The extension catalogue

- `@sprintengine/extension-sdk/catalogue`: catalogue format 1 (`Catalogue`,
  `CatalogueEntry`, `CatalogueRelease`), a strict `validateCatalogue`, the
  tolerant `readCatalogue` Studio runs, `selectCatalogueRelease`, and the kill
  list, owner records and release lock beside it. `catalogue.schema.json`
  ships for editors; the `catalogue` guide topic carries the reference.
- `sprintengine-extension release-entry [dir]` prints the release entry a
  catalogue lists for the committed HEAD: its commit, the content hash Studio
  checks at install, tier, `minimumStudio`, permissions and contributions, the
  folder's `source.path`, and the id it is listed under.

An extension is a declarative `extension.json` now, not a `manifest.json` and
`register*` calls. There are no users of the old format yet, so it is gone
with no compatibility path: nothing migrates it, nothing reads it, and an
extension built against 3.x must be rewritten to this one.

### Skills, MCP servers and providers are contributions; the plugin bundle is gone

- `contributes.skills`, `contributes.mcpServers` and `contributes.providers`
  in extension.json are how an extension hands agents a skill, an MCP server
  or a model provider. They replace the marketplace plugin bundle and the
  provider folder (`~/.sprintengine/plugins`). Each is declarative, and they
  are no longer reserved points.
  - A skill (`{ id, path }`) names a folder holding a `SKILL.md`. Agents are
    handed a copy named `x<8 hex of a hash of the install key>-<skill id>`
    (its folder and its `name`, within the Agent Skills naming rule), whose
    frontmatter keeps only `name` and `description`; any other
    key is dropped and listed as ignored at install. It asks for no approval.
  - An MCP server is `stdio` (`command`, `args`, `env` as `{ name, value }`
    pairs; `${extensionPath}` stands for the installed folder) or `http`
    (`url`: https, or plain http to localhost). No value may name a variable
    or a file of the person's machine (`${NAME}`, `${env:NAME}`,
    `{env:NAME}`, `{file:path}`), which an agent CLI would fill in from the
    person's environment; only `${extensionPath}` is filled in, by Studio,
    and never in a `url`, which names no reference at all.
    Agents see it as
    `<publisher>_<id>_<server id>`. A hosted one asks for no approval. A local
    one is approved at install, bound to its command, arguments, environment
    and every file the extension ships, so an update that changes any of them
    asks again.
  - A provider (`{ id, name, baseUrl, chatCompletionsPath?, modelsPath?,
models, apiKey? }`) is an OpenAI-compatible endpoint, known as
    `<publisher>.<id>/<provider id>`. Its key is entered in Settings, never
    read from the environment, and sent only to `baseUrl`'s origin; a path that
    would leave that origin fails validation. It asks once, and again when an
    update moves it to another origin.
- New exports for the rules the validator, the install review and Studio
  share: `EXTENSION_PATH_TOKEN`, `withExtensionPath`, `mcpCommandProblem`,
  `extensionPathUseProblem`, `mcpServerUrlProblem`, `holdsVariableReference`,
  `variableReferenceProblem`, `agentEndpointUrlProblem`, `providerPathProblem`,
  `providerEndpoint`, `providerOrigin`, `extensionMcpServerName`,
  `extensionProviderId`, `SKILL_FILE_MAX_BYTES` and
  `SKILL_FOLDER_MAX_FILES`; types `ExtensionSkillContribution`,
  `ExtensionMcpServerContribution` and `ExtensionProviderContribution`.
- A new template, `agent-kit`: a skill and a local MCP server in plain
  JavaScript, with no worker.
- The `sprintengine-extension plugin` commands (`plugin scaffold`, `pack`,
  `sign` and `verify`, and their `plugin-*` spellings) are gone, with the
  `plugin.json` bundle helpers: `validateMarketplacePluginManifest`,
  `parseMarketplacePluginManifest`, their authoring variants,
  `MARKETPLACE_COMPONENT_KINDS`, `retiredMarketplaceComponentIssue` and the
  component digest functions. Studio installs no bundle any more, so nothing
  reads one.

### extension.json

- An extension is a folder with `extension.json` at its root. It says what the
  extension is (`id`, `version`, `name`, images), the oldest Studio it runs on
  (`engines.studio`, `>=0.13.0` at least: `EXTENSION_MANIFEST_SINCE`), the
  most authority it needs (`tier`: `content`, `declarative`, `ui` or
  `worker`), its `permissions`, its worker (`main`) and what it adds to Studio
  (`contributes`: `commands`, `menus`, `topBarItems`, `panels`, `doors`,
  `settingsSections`, `customEditors`, `mcpTools`). Other point names are reserved and must be
  empty.
- `validateExtensionManifest(raw, { authoring })` and `parseExtensionManifest`
  are the one validator, used by Studio, the CLI and the templates. Unknown
  keys are refused at every level. A contribution above the tier, a menu or
  top bar item naming nothing the extension contributes, an MCP tool without
  `tools:contribute`, or an unsafe path fails. With `authoring: true`,
  `engines.studio` must cover the newest field the manifest uses.
- The package ships the JSON Schema as `extension.schema.json`
  (`@sprintengine/extension-sdk/extension.schema.json`), and the guide's
  `manifest` topic carries the field reference, both generated from the
  validator's field table.
- Studio installs an extension under its install key, `<publisher>.<id>`;
  a folder install is `local.<id>`. `extensionInstallKey`,
  `parseExtensionInstallKey` and `isReservedExtensionId` (`studio-*`,
  `sprintengine-*`) say how.

### Code

- **MCP.** `McpConnectionMetadata.ownersDevice`: true when the calling paired
  device is the owner's own, paired with `machine:operate`. The transport sets
  it from the pairing at each call. A missing value means false.
- A panel, door or settings section names an `entry`: a module exporting
  `mount(root, studio)`, loaded as written (see "No build step"), which draws into `root`, calls
  `studio.ready()` once drawn, and may return a cleanup. Studio loads it into
  a sandboxed frame of its own and shares no React or UI kit with it, so it
  brings what it draws with (see "Surfaces run in frames").
- The worker is `main`: a module exporting `activate(studio)`, named
  or as its default. It registers its methods (`registerMethods`) and serves
  the MCP tools extension.json declares (`registerMcpTools`; a tool not
  declared is refused, and the declaration's description and access win). A
  command without an `action` runs the worker method of its name with an
  `ExtensionCommandContext`.
- The worker runs in a Node process of its own, one per extension, with a
  clean environment and its output in the extension's log. It starts when
  something needs it and is stopped after five idle minutes, unless
  extension.json says `background: true`; a listener lasts only while it runs.
  Every call into Studio crosses to Studio's process, so these answer
  promises now: `MainHost.getModuleAppState`, a conversation service's
  `list`, a companion's `attach` and `status`. A companion's validator may
  answer a promise.
- Work a call into the worker sets going (a timer, say) may call Studio only
  while that call lasts; after it ends Studio refuses it. Only a
  `background: true` worker's own work, from `activate` and its startup hooks
  on, may call at any time.
- `MainHost.provideService` is gone: a worker cannot provide a service from
  its process. `createFakeMainHost` no longer offers it.
- `contributes.mcpTools[].inputSchema` declares a tool's parameters, listed
  before the worker has ever run; the schema the worker registers must take
  no more than it.
- `HostCapability` drops `electron-main`: a worker never runs where Electron is.
- New types: `ExtensionMount`, `ExtensionMountStudio`, `ExtensionSurface`,
  `ExtensionActivate`, `ExtensionCommandContext`, `ExtensionUiEntry`,
  `ExtensionWorkerEntry`, `ExtensionManifest` and its contribution types.
- Removed: `RegisterMain`, `RegisterRenderer`, every `register*` on
  `RendererHost` and the contribution types they took, `openWorkspace`,
  `openModalSurface`, `setSurfaceView`, `MainHost.registerSkills`,
  `hostApiVersion`, `HOST_API_VERSION`, `HOST_API_MIN_SUPPORTED`,
  `checkHostApiCompatibility`, `validateThirdPartyModuleManifest` (the bundle
  base is `validateBundleBaseManifest`), and the `./ui`, `./surface`,
  `./testing/kit` and `./testing/register` exports. Workspace types are gone.
- A plugin bundle (`plugin.json`) no longer carries a `module` component; one
  that names it is refused.

### Signing

- A signature is `extension.sig` beside extension.json: the sha256 of every
  file in the folder (extension.json included), the signer's public key and
  an ed25519 signature over the digests (`signExtensionFiles`,
  `verifyExtensionSignature`, `parseExtensionSignature`,
  `extensionContentFingerprint`). extension.json carries no `files` or
  `signature`, and the build never rewrites it.
- `sprintengine-extension pack`, `sign` and `verify` work on an extension
  folder.

### Templates and testing

- Templates: `blank`, `panel`, `door` (was `global-surface`),
  `chat-companion`, `top-bar-item`, `settings-section`, `backlog-action`,
  `file-action`, `mcp-tools`. `workspace-type` is gone. Parts: `main`, `mcp`,
  `settings`, `door`; `add` merges a part's contributions and permissions into
  extension.json and raises `tier` when it must.
- A project keeps the extension in `extension/` (`extension.json`, its
  source in `extension/src/`); see "No build step" for its scripts.
- `createFakeMainHost({ manifest })` and `createFakeFrameStudio({ manifest,
main })` take the parsed extension.json; the install key defaults to
  `local.<id>`. `registrations`, `render.*`, `runCommand` and
  `installTestingKit` are gone. `renderToHtml` stays.
- The guide's `ui-kit` topic is now `styling`: drawing a surface yourself.

### Permissions checked at the host; approvals replace trust

- `permissions` is a new closed vocabulary, `EXTENSION_PERMISSIONS`:
  `workspace:read`, `workspace:operate`, `conversation:read` (every chat,
  read only), `backlog:read`, `backlog:operate`, `providers:read`,
  `usage:read`, `storage:own`, `settings:own`, `secrets:own`,
  `notifications:show`, `conversation:own`, `conversation:bypass`,
  `chat:draft`, `schedules:own`, `agents:generate`, `agents:companion`,
  `github:api`, `tools:contribute`. The old names (`filesystem:*`,
  `process:spawn`, `network`, `ipc:*`, `module:bridge`, `backlog.*`,
  `storage`, `secrets`, `github`, `mcp:tools`, …) fail validation, and
  `KNOWN_CAPABILITY_PERMISSIONS` is gone. An extension's own methods need no
  permission.
- Every host method an extension can call has a row in
  `EXTENSION_HOST_SERVICES` and `EXTENSION_MAIN_HOST_METHODS` (replacing
  `MODULE_SERVICE_REQUIREMENTS`): the permission the extension's approval
  must hold, and what whoever set the call off must hold. Studio checks both
  on every call. A refused call answers `not_permitted` or
  `approval_required` (replacing `permission_missing`) in the method's
  failure shape, rejects for an async method with none, or throws. What a
  method hands back that can be called (a companion's handle, the function
  that stops a watch) has rows of its own (`returns`), and is checked at each
  call.
- A signature no longer lets an extension run: the person approves it, bound
  to a fingerprint over its permissions, tier, worker, background and files.
  A signature by a trusted publisher key is shown as verified.
- The fake hosts refuse what the gate refuses, from the same table, and list
  each refusal in `undeclared` (`{ what, needs }`; `checked` is gone).
- Templates and the fixture ask for the new names.

### Surfaces run in frames

- A panel, door or settings section runs in a sandboxed frame of its own, on
  every client (the desktop app, a desktop window paired with another
  machine, a browser): no Node, no network, nothing of Studio's window. The
  `studio` its `mount` is handed is new, and is the only way out of the frame:
  `surface`, `host.call(method, params, { signal })` and `host.has(method)`,
  `methods<Contract>()` (the worker's declared methods), `on('push' |
'theme')`, `theme` and `ready()`. `ExtensionFrameMethods` types the host
  methods, and `EXTENSION_FRAME_METHODS` says what each needs of the
  extension and of whoever opened the surface: `workspace.*`, `backlog.*`,
  `usage.query`, `storage.*`, `settings.*`, `files.*`, `notify`, `toast`,
  `chat.draft`, `tabs.focus`, `doors.open`, `worker.read` / `.operate`. A
  refused call rejects with an `ExtensionFrameError` and its `code`.
- A frame's calls are held to what the extension's approval held when its
  document was built, as well as to what it holds now. When an update that
  asks for more is approved while a surface is open, its next call is
  refused on the Studio protocol as `frame_outdated` (`extension.call` names
  the document it came from as `frame`): the call rejects with
  `unavailable`, and Studio draws the surface again from the extension as it
  is now.
- A frame cannot navigate away from its document: in a browser tab it sits
  inside Studio's wrapper document (`/ext-frame-host/<hash>`), whose policy
  lets it load only that document, and the desktop app refuses the
  navigation, so setting `location` or a meta refresh goes nowhere. A frame
  that unloads anyway is closed.
- New permissions `workspace-files:read` and `workspace-files:write`: a
  surface's `files.read`, `.stat`, `.search` and `.write`, inside a
  workspace's folder only, never through a link out of it, never to a file
  with a second name, and never writing under `.git`. `workspace-files:write`
  is full access: the approval says so.
- Studio puts the person's theme in the frame as the `THEME_TOKENS` custom
  properties (`--bg-surface`, `--text-default`, …), updated in place, and a
  kit stylesheet (`se-heading`, `se-muted`, `se-button`, `se-input`,
  `se-list`, `se-list-row`). The `--sem-*` properties do not reach a frame.
- Removed: `RendererHost` and everything only it used (`ModuleToastInput`,
  `ModuleOpenExternalResult`, `ModuleFocusTabInput`, `ModuleColorScheme`,
  `WorkspaceFileWatchEvent`), `EXTENSION_RENDERER_METHODS`,
  `extensionRendererRefusalMessage`, `getAssetUrl` and its asset scheme, and
  the `chat.open`, `chat.open-options`, `module-assets`, `toast`,
  `active-workspace` and `open-external` capabilities. A surface opens no
  external link yet.
- `createFakeRendererHost` is `createFakeFrameStudio`: the frame's `studio`
  with a fake Studio behind `host.call`, checked as Studio checks it, against
  the manifest and against what whoever opened the surface holds (`invoker`).
- The approval says what a `ui` extension's code can do: it runs isolated,
  and can do only what the person allows. A worker's still says full access.

### Studio's events and the person's terminals

- `contributes.events` (worker tier, at most five, no longer reserved) lists
  the Studio events a worker hears with `studio.events.on(event, handler)`,
  which answers `{ dispose() }`: `workspace.created`, `workspace.removed`,
  `workspace.changed` (each needs `workspace:read`) and `agent.status.changed`
  (needs `conversation:read`). A worker that is not running is started to hear
  one; its handler runs as the extension's own work. The payloads are
  `ExtensionEventPayloads`; the `events` guide topic carries the table.
- A surface hears the same events, and the window's own
  `editor.typography.changed`, with `studio.on(event, listener)`, which calls
  the new frame method `events.subscribe`: held to the extension's approval
  and to whoever opened the surface.
- The permissions `terminals:send` and `terminals:read`, worker tier only, and
  `getTerminalService(studio)`: `send`, `create`, `read` (at most 2000 lines)
  and `close` (only a terminal the extension opened; `send` types only into
  one it opened or one in a workspace a window shows now), and `list` (the live
  terminals, at most 50, with `terminals:read`). Whoever set a call off must
  be the person at this machine, and not from a browser tab.
- `sprintengine-extension dev emit <dir|key> <event> --studio --data <json>`
  (and the tool `extension.dev.studioEvent`) fires one of Studio's events at a
  development folder's worker and surfaces alone, its payload checked against
  the event's shape. Its worker's handlers run as whoever fired it, under an
  agent's own permission preset; an agent below `bypass` reaches the worker
  alone (`surfacesWithheld`), since surfaces answer as the person.
- A worker that lists `workspace.changed` hears each workspace as it is when
  it starts, and a surface when it subscribes (again after a reconnect),
  before any change.
- `host.supports('events')` and `host.supports('terminals')`.
- `createFakeMainHost` serves both: `fake.events.fire(event, payload)` and
  `fake.services.terminals` (`setShownWorkspaces` narrows where `send` types); `createFakeFrameStudio`'s `studioEvent(event,
payload)` reaches `studio.on` once its subscription was admitted.

### Pull requests

- `getPullRequestService(studio)` reads GitHub pull requests as BuildDog
  reads them, with the permission `pull-requests:read`. The approval flags
  that permission for a second look, because it reads any pull request that
  the person's GitHub sign-in can see, private repositories included. `get({ url })`
  answers a `ModulePullRequest`: its number, title, state (`open`, `merged`
  or `closed`), whether it is a draft, its checks counted as passed, failed
  and pending, when it merged, and when BuildDog last read it. BuildDog reads
  it now only when it never has, or when it is open, on no watch and more
  than a minute old. Otherwise the answer is what BuildDog's own schedule
  last read.
- `watch({ url }, listener)` holds the pull request on BuildDog's own
  schedule, which reads it every two minutes while a window is in front and
  every ten minutes otherwise, however old it is, until it merges or closes.
  The listener hears its first reading and every reading that moves. The
  call answers the function that stops the watch. A pull request that no
  chat opened is held for as long as the extension holds it and is never
  written to BuildDog's table. The watch lasts as long as the listener, so an
  on-demand worker that stops after its idle minutes stops its watches too.
  An extension that must hear merges sets `background: true` and watches its
  pull requests again each time its worker starts.
- BuildDog keeps limits for each extension: 50 different pull requests held
  at once (100 watches in all), and 30 reads of GitHub in ten minutes, with at
  most five waiting. A `get` that has to ask GitHub pays for one read, and so
  does a watch of a pull request that BuildDog has not read yet. Past them,
  the new error code `limit_reached` answers, and `watch` throws it before
  answering. A pull request that could not be read is not asked for again for
  ten minutes.
- `host.supports('pull-requests')`. The types are `ModulePullRequestService`,
  `ModulePullRequest`, `ModulePullRequestState`, `ModulePullRequestChecks`,
  `ModulePullRequestResult` and `ModulePullRequestErrorCode`.
- `createFakeMainHost` serves it as `fake.services.pullRequests`: `set(input)`
  puts a pull request in the world or moves it. `setUnreadable(url)` makes reads of it
  fail as they do where `gh` cannot read it, and `watched()` lists what the
  extension holds.

### Usage limits

- `getUsageLimitsService(studio)` reads the usage limits of the person's
  Claude Code and Codex plans, as the CLIs on the machine report them to
  BuildDog. `get()` answers one snapshot for each CLI. A snapshot names the
  runtime id that `create` takes (`claude-code`, `codex`), says whether every
  chat on it is held back now (`limited`) and until when (`resetsAt`), and
  lists the plan's windows. A window that meters one model has
  `scope: 'model'`, and `model` names the family that it meters where the CLI
  says which. `onChanged(cb)` hands you the new limits when a reading changes
  them. It needs the new permission `limits:read`, which the approval words
  as "See your plans’ limits and when they reset". Check
  `supports('usage-limits')`. BuildDog reads no limits for other CLIs, or for
  a CLI that runs on an API key.
- `usageLimitFor(limits, { cli, model })` answers whether a chat on that CLI
  and model would be held back now, and until when.
- A chat that a usage limit stopped carries `usageLimit` in its summary
  (`cli`, `limit`, `resetsAt`, `hitAt`, `resumeAt`, `failure`) until the limit
  resets or BuildDog's resume goes out, and `watch` moves when it changes.
  Only an extension approved for `limits:read` reads it.
  `resumeAt` is set only when the person asked BuildDog to resume the chat.
- `@builddog/extension-sdk/testing`: `services.usageLimits` sets a CLI's
  limit and its reset time (`limit`, `set`, `clear`), and
  `services.conversations.setUsageLimit` sets a chat's `usageLimit`.

### Opening a chat

- Breaking: `ModuleOpenChatInput` and `ModuleOpenChatResult` are gone.
  `RendererHost.openChat` left the SDK with the move to frames, and nothing
  could use the two types since.
- A surface opens a chat with
  `studio.host.call('tabs.focus', { workspaceId, kind: 'chat', id })`. It
  now brings the chat to the front before it selects the tab, so a door or a
  modal surface no longer hides the result. It reaches any chat that the
  window holds, not only the extension's own, and that includes a chat on
  another paired machine.
- `tabs.focus` answers `{ focused: false }` and moves nothing when the window
  does not hold the chat (another window's chat among them), when the chat
  has no such agent, or when a file has no tab. The window comes forward only
  once the chat or the tab is known to be there.
- `tabs.focus` answers `{ focused: false }` from a surface that the person
  cannot see: a panel in a tab that is not selected, a panel in a chat that
  is not in front, a door that is not open, or a minimized window.

### Corners and the popover shadow

- A frame's theme now carries `--radius-xs` (4px, a chip or a badge),
  `--radius-sm` (6px, a control), `--radius-md` (8px, a menu or a tooltip),
  `--radius-lg` (12px, a card or a panel) and `--shadow-popover`, which
  follows light and dark. An older BuildDog does not set them, so give each
  one a fallback, such as `var(--radius-sm, 6px)`. A worker can ask
  `supports('shape-tokens')`.

### Agent hooks

- `contributes.hooks` (worker tier) lists the points the worker hooks, each
  with `onError: "pass"` (the default) or `"deny"`: `agent.launch.before`,
  `agent.prompt.before`, `agent.tool.before`, `agent.tool.after`,
  `terminal.write.before`, `workspace.create.before`,
  `workspace.create.after` and `editor.save.before`. It is no longer
  reserved.
- `studio.registerHooks({ point: handler })` serves them. A handler answers
  nothing, `{ change: { … } }` (only the fields its point allows) or
  `{ deny: reason }`; Studio runs the installed extensions' in the order of
  their install keys, then the development folders' in the order they were
  registered, waits at most two seconds on each (a worker's start is not counted),
  and a hook that fails passes, or refuses with `onError: "deny"`. A hook runs
  as whoever set off the action, so its calls into Studio are held to them.
- `EXTENSION_HOOK_POINTS`, `EXTENSION_HOOK_SPECS` (what each point carries,
  may change and says in the approval), `EXTENSION_HOOK_TIME_LIMIT_MS`,
  `readExtensionHookAnswer` and the event types (`ExtensionHookEvents`,
  `ExtensionAgentToolCall`, `ExtensionHookHandlers`, …).
- `createFakeMainHost` serves hooks: `fake.hooks.fire(point, event)` runs the
  worker's and says what it decided; `fake.hooks.registered()` lists them.
- The approval names each hooked point in plain words, and an update that
  hooks a new one asks again.
- A `hook-guard` template, the `hooks` guide topic, and
  `examples/tool-guard/`: a guard refusing `rm -rf` with an after hook that
  logs.

### Content contributions

- Four points, all `content` tier, so an extension carrying only them installs
  with no approval prompt: `syntaxes` (TextMate grammars, with an optional
  language configuration), `keybindings` (to an own command or one of
  Studio's command actions), `statusBarItems` and `settings` (a schema Studio
  draws in Settings; code reads the values with `settings:own`). They are no
  longer reserved.
- `parseTextMateGrammar`, `validateTextMateGrammar`,
  `parseLanguageConfiguration` and `validateLanguageConfiguration` check a
  syntax's files the way Studio does at install and when it serves them;
  `sprintengine-extension pack` runs them too. `keybindingProblem`,
  `settingValueProblem` and `extensionSettingDefaults` answer the rest.
- `examples/content-sample/` is a content extension carrying one of each.

### Custom editors

- `customEditors` (`ui` tier) open the person's files of a type in the
  extension's own editor, drawn in a frame in the file's tab: by suffix
  (`extensions`) or exact name (`filenames`), `priority` `default` (opens
  matching files) or `option` (offered under Open with), and `contentKind`
  `text` or `bytes`. A file Studio's own editor has a language for, by suffix
  or by name, is only ever offered. A document is at most 1 MiB of text or
  768 KiB of bytes (`EXTENSION_EDITOR_TEXT_MAX_BYTES`,
  `EXTENSION_EDITOR_BYTES_MAX_BYTES`).
  It needs `workspace-files:read`, and
  `workspace-files:write` to save; without it the file opens read only. A
  new editor, or one that takes more files, is asked for again on update. No
  longer reserved.
- A custom editor's `studio.document`: `get`, `onDidChange`, `applyEdit`
  (whole-document edits against a version, refused `conflict` with the
  current document when it moved), `onWillSave`, and `session()`, the sync in
  one call (`decode`, `encode`, `merge`, `change`, `flush`, `onReplace`).
  Studio keeps the unsaved state, saves and watches the file. Types:
  `ExtensionEditorDocumentApi` and its kin; `customEditorMatchRank` says how
  well an editor matches a file.
- `files.read` takes `encoding: 'base64'` for a file's bytes and answers its
  `sha256`; `files.write` takes `encoding` and `expectedSha256`, and is
  refused `conflict` when the file changed since it was read. Writes to one
  file take turns. The error codes `conflict` and `missing` (the file or
  folder named is not there) are new.
- `createFakeFrameStudio({ document })` gives a custom editor its document in
  a test, the same `studio.document` the frame runs, with
  `frame.document.replace`, `.save`, `.edits` and `.refused`.
- The `editor` template: a `.kv` file as a form of keys and values.
  `examples/todo-editor/` is a custom editor for `.todo` files, in plain
  JavaScript with no build.

### No build step: development folders and the dev loop

- Studio loads an extension's source as written, installed and development
  extensions alike. A surface's `entry` may be `.js`, `.mjs`, `.ts`, `.mts`,
  `.tsx` or `.jsx`: types and JSX are removed with every line kept, and JSX is
  the classic form calling `h()` and `Fragment`, which the author imports from
  a file of their own. A surface imports only its own files, by relative paths
  (`./list` finds `list.tsx`, `list.ts`, … and `list/index.*`; `./list.js`
  finds `list.ts`); a package by name is refused, at its file and line. A
  transpiled file is at most 1 MiB, and a surface loads at most 500 modules.
- A worker's `main` may be `.js`, `.cjs`, `.mjs`, `.ts`, `.mts` or `.cts`,
  stripped of its types by Node's own transpiler (no `enum`, `namespace` or
  JSX), with extensionless relative imports. `@sprintengine/extension-sdk`
  resolves from the extension's own `node_modules`, else from the SDK of the
  Studio running it.
- A new subpath, `@sprintengine/extension-sdk/source`: how Studio and the CLI
  transpile and gather a surface's modules (`transpileExtensionSource`,
  `buildSurfaceModules`, `moduleCandidatePaths`, `formatSourceProblem`,
  `EXTENSION_MODULE_EXTENSIONS`, `MAX_TRANSPILED_SOURCE_BYTES`,
  `MAX_SURFACE_MODULES`). The SDK now depends on `sucrase` and
  `es-module-lexer`.
- Development folders: a folder holding extension.json that the owner
  registers on a Studio (`sprintengine-extension dev load`, or Settings →
  Extensions → Install → As a development folder). It loads from where it is,
  under `local.<id>`, after every installed extension, in registration order,
  and its hooks run in that order. One whose key an installed extension has
  stands in for it while registered. `node_modules`, `.git`, dotted files and
  folders and symbolic links in it are left out; it holds at most 2000 files
  and 50 MiB.
  Saving a file reloads it within a moment: its worker restarts on the new
  code and its surfaces redraw on every client.
- A development folder is approved once, for its folder and its access, not
  its code: a save keeps the approval, a save that asks for more asks again,
  asking for less keeps it, and removing the folder forgets it. Its approval
  and an installed extension's with the same key never cover each other. Its
  `extension.sig` is not read. Every folder asks once, even one that asks for
  nothing. Only the person approves, with a click in Studio's window, which
  asks them as soon as a folder is registered (or in Settings > Extensions):
  nothing on the command line or over Studio's tools approves, so an agent may
  register a folder but never approve it. A folder with an installed
  extension's key replaces it only once approved; the installed one runs
  until then. A folder is loaded only while it is the folder it was
  registered as, never inside Studio's extensions or data folder, and its
  surfaces import only the files it holds, never through a link. Installed
  extensions are unchanged: their approval binds their files.
- An install, an approval or an update loads live, without restarting Studio.
- Errors at their file and line: a frame's `console.error` and `console.warn`,
  uncaught errors and unhandled rejections reach the extension's log as
  `[frame] src/panel.ts:28:17 message` (at most 20 lines every 10 seconds),
  through the new frame host method `log.write` (no permission;
  `createFakeFrameStudio` keeps them in `frame.logs`). A worker that fails to
  activate says `src/greet.ts:4:7 message`, and a surface whose code does not
  load draws its error in the frame at its file, line and column.
- New CLI commands, each with `--json` printing `{ ok: true, result }` or
  `{ ok: false, error: { code, message, data?, nextSteps? } }`, and exit
  codes 0 (ok), 1 (an error), 2 (`extension_invalid`) and 3
  (`approval_required`); the codes are `CLI_ERROR_CODES`.
  `validate` (a folder, or its extension.json; its skill folders checked as
  Studio checks them, and the host calls its code writes out checked against
  the host methods and its permissions), `inspect`, `test` (the project's
  `*.test.ts`, `.tsx`, `.jsx` … tests with its own Vitest when it has one
  installed, else `node --test`, TypeScript and JSX as Studio loads them) and
  `check` (validate, activate the worker against the fake host, build each
  surface) run on this machine without Studio.
  `dev load`, `reload`, `watch`, `unload`, `list`, `logs`, `request`
  (`--timeout-ms`), `hook` and `emit` drive the running Studio through its
  gateway's local socket (`--data-dir` for another profile); `dev watch`
  prints one JSON object per line (`loaded`, `waiting`, `approved`, `check`
  with the folder offline and how Studio runs it now, `shot`, `shot_failed`,
  `reloaded`, `log`, `status`, `approval`, `unloaded`, `disconnected`) and
  waits while the folder waits for approval. `request`, `hook`, `emit` and
  `shot` reach development folders only, as their caller. `list` and `logs`
  cover installed extensions too. `shot` writes a PNG of a surface as the
  desktop app draws it. A worker lent Studio's copy of the SDK cannot import
  `@sprintengine/extension-sdk/source`, which needs the SDK's own
  dependencies, and is told so. The `dev-loop` guide topic is the reference.
- Templates have no build: the source is in `extension/src/`, and the scripts
  are `typecheck`, `test`, `validate`, `check`, `dev`
  (`sprintengine-extension dev watch extension --check --shot
extension/.sprintengine/shots`), `pack` and `keygen`. `build:ui`,
  `build:main`, `dev:install`, `scripts/validate.mjs` and the smoke test are
  gone; templates draw with plain DOM and keep their styles in a string.

## 3.0.0-beta.1

Host API 3: the SDK is renamed. Modules are called extensions everywhere
Studio speaks of them, and this package with them.

### Breaking: a new name

- The package `@sprintengine/module-sdk` is now `@sprintengine/extension-sdk`,
  and its CLI `sprintengine-module` is now `sprintengine-extension`. Change the
  dependency in `package.json` and every import; nothing else in the API
  changes.
- A window half imports `@sprintengine/extension-sdk/ui` and
  `@sprintengine/extension-sdk/surface` at runtime, which Studio provides
  under that name only. Point the window build's `--external` flags at them.
- `HOST_API_VERSION` and `HOST_API_MIN_SUPPORTED` are 3. A module built for
  host API 1 or 2 is refused (`host_api_too_old`); set
  `"engines": { "hostApi": 3 }` and rebuild.
- Studio installs extensions under `~/.sprintengine/extensions/`; the
  templates' `dev:install` copies there, and `SPRINTENGINE_USER_EXTENSION_ROOT`
  replaces `SPRINTENGINE_USER_MODULE_ROOT`. There is no migration: nothing
  under `~/.sprintengine/modules/` is read any more, and receipts of bundles
  installed before this release are dropped. Rebuild an extension against this
  SDK and install it again into `~/.sprintengine/extensions/`.
- Skill folders and MCP server entries that a bundle installed before this
  release copied into workspaces and agent configs are not cleaned up, since
  its receipt is dropped: remove them by hand before installing it again.
- The Studio protocol entries a module's window half reaches are
  `extension.read` and `extension.operate` (they were `module.read` and
  `module.operate`), and the host's refusals are `extension_unavailable` and
  `extension_method_unknown` (they were `module_unavailable` and
  `module_method_unknown`). The SDK's own types keep their names.

## 2.0.0-beta.1

Host API 2: a module's window code reaches its `entry.main` through methods
it declares, carried over the Studio protocol to the server the module runs
on, instead of IPC channels. Host API 1's `registerIpc` and `invoke` are gone
with no shim, and Studio no longer loads a module built for host API 1.

### Breaking: declared methods replace IPC channels

- `MainHost.registerMethods<Contract>({ name: { access, params, handler } })`
  replaces `registerIpc(channel, handler)`. A method says who may call it
  (`access: 'read'`, which changes nothing, or `'operate'`, carried out once
  per command id), reads its params with its own validator
  (`(value) => { ok: true, params } | { ok: false, message }`), and its
  handler gets `(params, { clientId, commandId? })` and answers
  `{ ok: true, result }` (JSON) or `{ ok: false, code, message }`. Names are a
  lower-case letter, then letters, digits, dots and dashes; the module id is
  their namespace, so no `<moduleId>:` prefix. Declaring methods needs
  `module:bridge` (or the broad `ipc:invoke`); without it `registerMethods`
  throws.
- `RendererHost.methods<Contract>()` replaces `invoke(channel, payload)`:
  `read(method, params)` offers the contract's `read` methods,
  `operate(method, params, { commandId? })` its `operate` ones. A call never
  throws: the module's refusals and the host's (`module_unavailable`,
  `module_method_unknown`, `invalid_params`, `scope_required`, `unavailable`)
  are answers (`ModuleCallAnswer`).
- New types: `ModuleMethodAccess`, `ModuleMethodContract`,
  `ModuleMethodContracts`, `ModuleMethodParsed`, `ModuleMethodAnswer`,
  `ModuleMethodContext`, `ModuleMethodRegistration(s)`, `ModuleCallAnswer`,
  `ModuleCallRefusalCode`, `ModuleMethodsClient`, `ModuleReadMethod`,
  `ModuleOperateMethod`, `ModuleMethodErrorCode`; values `isModuleMethodName`
  and `MODULE_METHOD_MAX_CHARS`. Removed: `IpcInvokeHandler`,
  `ModuleBridgeRefusalCode`.
- `HOST_API_VERSION` and `HOST_API_MIN_SUPPORTED` are 2. A manifest declaring
  `"engines": { "hostApi": 1 }` is refused (`host_api_too_old`) with a message
  that names what to change; Settings and the bell show it.
- Testing: `createFakeMainHost(...).methods.read` / `.operate` / `.declared()`
  replace `ipc.invoke` / `ipc.channels()`, refused as the host refuses; the
  fake renderer host's `methods()` reaches the main fake.
- Templates, the `main` part (now with `src/methods.ts` and `module:bridge`
  always) and the guides use declared methods.

### Removed

- The `memoryGraphEnabled` command availability: the knowledge graph panel it
  gated is gone. `memory-graph` stays a reserved module id. A module that
  names the condition still compiles, since the union is open, and reads it as
  unsatisfied.

### Added

- **`workflow_updated`** joins `ModuleConversationEventType`: where a workflow
  the chat's agent ran stands, its phases and its agents as the runtime
  reported them. Each event carries the whole workflow, and a module that does
  not know it skips it.
- `ScheduledAgentView.waiting`: why the machine a scheduled agent lives on
  cannot run it now, in words, while its times pass without a run. Absent when
  it can run.

To move a module from host API 1: write a contract type for its channels, turn
each `registerIpc('<id>:name', (event, payload) => result)` into a
`registerMethods` entry with an access, a params validator and a handler
answering `{ ok: true, result }`, turn each `host.invoke('<id>:name', payload)`
into `host.methods<Contract>().read('name', params)` (or `.operate`), and set
`"engines": { "hostApi": 2 }`.

## 1.0.0-beta.1

Automations became scheduled agents: a prompt and a cron schedule, each run a
new chat. The app no longer has an automations engine for a module to extend.
Beside that, it adds the Backlog, usage, activity and text-generation
services, the shell's notifications and window context, main-host plumbing,
`module:bridge`, the testing kit, and companion tools, turn replies and
scheduled-agent runs, all additive under host API 1.

### Changed: module events are JSON

- `MainHost.emit` payloads cross the Studio protocol's `module.events` stream,
  so a payload must be a JSON value (plain objects, arrays, strings, finite
  numbers, booleans, null). Anything else (a `Date`, a `Map`, a class
  instance, `NaN`, a cycle) throws from `emit`, naming where it is, in the app
  and in the test host alike. The delivery contract is otherwise unchanged.

### Changed: the extension guide replaces the extension-builder skill

- The `sprintengine-extension-builder` skill is gone from the package
  (`skills/`), and `scaffoldModuleProject` no longer writes it into
  `.agents/skills/` and `.claude/skills/`: its `skillsRoot` option,
  `defaultSkillsRoot` and the `EXTENSION_BUILDER_SKILL_*` exports and
  `extensionBuilderSkillPointer` are removed. A project's `validate.mjs` no
  longer checks a skill pointer.
- Its content is the extension guide: Markdown topics in `guide/`, shipped in
  the package, with `EXTENSION_GUIDE_TOPICS`, `readExtensionGuideTopic` and
  `defaultGuideRoot` in the new `@sprintengine/module-sdk/guide` subpath.
  SprintEngine Studio serves the topics to agents with its `extension.guide`
  tool, and makes projects with `extension.create`.
- A scaffolded project's `AGENTS.md` sends its agent to the guide, and the
  project gains `scripts/check-toolchain.mjs` (it was the skill's).

### Added: Backlog, usage and activity services

- **Backlog writes.** `getBacklogService(host)` in `entry.main` — `list`,
  `getLocation`, `create`, `updateStatus`, `updateTriage`, `addLink`,
  `updateModuleMetadata` — and the renderer twins `getBacklogLocation`,
  `createBacklogItem`, `updateBacklogStatus`, `updateBacklogTriage`,
  `addBacklogLink`, `updateBacklogModuleMetadata`. Every write goes through
  the app's Backlog service in the project's mutation lane; `create` takes the
  app's create path and answers the new item's id, number and display id.
  Result-shaped (`ModuleBacklogResult`). `host.supports('backlog-write')`.
- **`BacklogItemView`** gains `numericId`, `displayId` (`MC-240`), `epic` and
  `modifiedAt`.
- **`watchBacklogItems(workspaceId, cb, { onError })`**: a workspace with no
  folder, one that cannot be resolved, or an unreadable Backlog now reaches the
  module (`BacklogWatchError`) instead of only the console.
- **Usage.** `getUsageService(host)` (`query({ from, to, groupBy })`,
  `onChanged`) and `RendererHost.queryUsage`: token usage of Studio chats and of
  the Claude Code and Codex sessions on the machine, each request counted once
  and attributed to open workspaces. New permission `usage:read`;
  `host.supports('usage')`.
- **Activity.** `getActivityService(host)` (`listChats`, `prompts`): the
  person's Studio chats and their messages with the tail of each reply,
  read-only, never tool output. New permission `conversation:read-all`, flagged
  as a broad scope in the consent prompt; `host.supports('activity')`.

### Changed

- **`backlog.read` and `backlog.write` are checked.** The Backlog service checks
  both on every call, and a third-party module's `listBacklogItems` /
  `watchBacklogItems` now throw without `backlog.read`, which the docs always
  asked for. The `listBacklogItems` doc no longer suggests writing an item's
  file: a module changes items through the host only.
- **Workspace storage is out of the project.** Workspace-scoped keys live in
  the project's store in the person's home
  (`~/.sprintengine/workspaces/<project>/modules/<moduleId>/`), one per
  project whichever checkout asks, instead of `<project>/.sprintengine/modules/`.
  The app moves existing keys there once; a file git tracks stays in the
  project and is no longer read. The API is unchanged.

<!-- Shell surfaces, notifications and the renderer host. All additive under host API 1. -->

### Added: shell surfaces, notifications and the renderer host

- **`MainHost.notify` reaches the bell.** A row in the notification bell of
  every open window, under the module's display name (stamped by the host).
  Rows sent before a window opens are kept (the last 50) and filed when one
  does; this works the same when Studio's server runs in a process of its own.
  `host.supports('notifications')` is true only where a client delivery is
  wired. The existing flood bound applies; the same words about two different
  targets are two rows, not a repeat.
- **`ModuleNotifyInput.target`** (`{ surfaceId, viewId? }`, type
  `ModuleNotificationTarget`): the row's Open lands on one of the module's own
  doors — never another module's — and the row counts on that door's drawer
  row until the door is opened. `ModuleNotification.target` carries it.
- **Actions on a module's own bell rows:**
  `registerNotificationActionProvider({ source: host.moduleId, … })` adds
  actions to every row the module's `notify` sent. `NotificationActionView`
  gains `title`, `message` and `surfaceTarget`.
- **Installed doors' nav entries and badges are drawn.**
  `registerDoorBadge({ rowId: <surface id> })` counts on the door's Extensions
  drawer row (the first row of a surface with `views`) and on the app rail's
  Extensions square, beside the module's unread bell rows filed under the door.
  `registerSidebarNavEntry({ id: <surface id> })` draws that row in the
  module's own component; `SidebarNavEntryRenderProps` gains the host's
  `badge` (`SidebarNavEntryBadge`). `host.supports('door-badges')`,
  `host.supports('sidebar-nav-entries')`.
- **`RendererHost.toast({ tone, message, detail?, action? })`** — transient
  feedback in the app's toast region, under the module's name, with at most one
  button (`ModuleToastInput`, `ModuleToastTone`). Returns a dismisser.
  `host.supports('toast')`.
- **`RendererHost.moduleId`** (`host.supports('module-id')`).
- **Commands get context.** `ModuleCommandDefinition.run(context)` receives the
  `ModuleCommandContext` of the window it ran in; a zero-argument `run` still
  works. `RendererHost.getActiveWorkspaceId()` and `watchActiveWorkspace(cb)`
  read the workspace the window shows. `host.supports('command-context')`,
  `host.supports('active-workspace')`.
- **`RendererHost.setSurfaceView(surfaceId, viewId | null)`** publishes which
  of a surface's `views` it is showing, so that drawer row reads selected
  (`host.supports('surface-view')`).
- **`RendererHost.openExternal(url)`** opens an absolute http(s) URL in the
  system browser through the app's own link path, answering
  `ModuleOpenExternalResult` (`host.supports('open-external')`).

### Added: UI kit and theme tokens

All behind `host.supports('ui-kit-extras')`, and `host.supports('chart-tokens')`
for the tokens.

- `@sprintengine/module-sdk/ui` exports `ContextMenu`, `MenuItem` and
  `MenuDivider`: a menu at a point, with arrow keys, Escape and focus return
  built in.
- `TaskCard` and `BoardLane`, the app's own task card and board lane, so a
  module's board is built from them.
- `DateTimeInput` (the native `datetime-local` / `date` / `time` control in the
  `Input` box) and `Toggle` (the app's switch).
- `Chip` (the static fact chip) and `ChipButton` (a pill that toggles, filters
  or wears an identity `tint`). `ChipButton` takes `variant: 'pill'` for a line
  of filters over a gallery: a control-height, fully rounded pill on the well.
- `GlobalSurfaceBar` takes an optional `crumb`: the page inside a surface whose
  rail picks pages, drawn as a breadcrumb after the title ("Settings ›
  General"). A host that predates it draws the title alone.
- `SafeMarkdown`: agent Markdown drawn like a chat reply, with raw HTML shown
  as text, http(s)-only links (`links: 'open' | 'copy' | 'none'`) and no
  fetched images.
- `SidebarNavButton` and the `RowBadge` type, so a nav entry draws the app's
  own row wearing its host-derived badge.
- `Select` takes `size: 'xs' | 'sm' | 'md'` (default `sm`) to sit level with
  the buttons in its row.
- `LinkButton` takes `ink: 'name'`: title ink, underlined on hover, for a
  row's name that opens its details.
- `CliModelPickerButton` takes `host.listChatRuntimes()` as is;
  `CliRuntimeOption[]` still works. Its doc no longer names the nonexistent
  `listAgentRuntimes()`.
- `SurfaceRail`'s `newAffordance` is optional, and every row field, `scope`,
  `search`, `filter` and `groups` is documented — including when a row is
  "rich" and that `scope` lives inside the filter menu as "Project".
- `THEME_TOKENS` adds `--chart-1` … `--chart-8` and `--chart-other`: ordered
  categorical series colours, never status, at 3:1 or better against
  `--bg-surface` in every theme and separable under common colour-vision
  deficiencies.

### Changed: shell surfaces

- `registerSidebarNavEntry` rows are drawn in the Extensions drawer as their
  door's row; an entry whose id names none of the module's global surfaces is
  not drawn. The sidebar's top-nav cluster they were documented for no longer
  exists.
- An installed module may register a notification action provider only for
  its own module id.
- The `global-surface` template no longer registers a nav entry: the door's
  drawer row is the way in.

<!-- End of shell surfaces, notifications and the renderer host. -->

<!-- Main-host plumbing: settings, workspaces, storage, GitHub, skills, MCP. -->

### Added

- **Settings in `entry.main`.** `MainHost.getModuleAppState(key)` and
  `watchModuleAppState(cb)` read the module's app-level state — what its
  Settings section writes — from a persisted copy main keeps, so a scheduler or
  poller sees the person's choices with no window open. Read-only.
  `supports('main-app-state')`.
- **Workspaces.** `WorkspaceContextService.list({ includeClosed: true })` adds
  the workspaces closed on this machine (`ModuleWorkspaceListEntry`, with
  `open` and `closedAt`); `supports('workspace-history')`.
  `getWorkspaceGitInfo(workspaceId)` on `MainHost` and `RendererHost` answers
  the branch and remotes, each with `owner/repo` for GitHub, SSH host aliases
  resolved; checked against `ipc:workspace-read`. `supports('workspace-git-info')`.
- **Storage.** `list({ prefix })`, `getMany({ keys })`
  (`supports('storage-query')`) and `watch({ workspaceRoot? }, cb)` with
  `ModuleStorageChange` (`supports('storage-watch')`).
  `MainHost.getModuleDataDir()`: a per-module directory under user data for
  data past the 1 MB value limit, removed at uninstall
  (`supports('module-data-dir')`). `MainHost.getAssetPath(relative)`: the
  main-side twin of `getAssetUrl`, verified files only — worker threads loaded
  from module files are supported (`supports('main-asset-path')`).
- **GitHub broker.** Allow-listed response `headers`, `ifNoneMatch` (a 304 is
  an answer) and `accept` (`ModuleGitHubMediaType`) — `supports('github-headers')`;
  read-only `graphql(query, variables)` — `supports('github-graphql')`;
  `download(request)` following GitHub's storage redirect with the token
  stripped — `supports('github-download')`. New error codes `invalid_query`
  and `redirect_not_allowed` (`ModuleGitHubErrorCode`).
- **Skills.** `MainHost.getSkillStatus(workspaceRoot, skillId)` checks without
  writing; `ModuleSkillStatus` is the exhaustive status vocabulary, including
  `delivered-at-launch`, `missing` and `update-available`.
  `supports('skill-status')`.
- **MCP.** `McpConnectionMetadata.verified`: true when a launch token or the
  tailnet transport proved the caller; always set on a module tool's context
  by a host that `supports('mcp-verified-identity')`.

### Changed

- A module MCP tool whose name collides with a core gateway tool (compared as
  clients file it: `a.b` and `a_b` are one name) or falls in a shell tool
  family is now a registration error naming the conflict; it used to be
  skipped with a log warning. Module-vs-module collisions use the same
  comparison.
- `EnsureSkillInstalledResult.status` is typed `ModuleSkillStatus` instead of
  `string`.
- `ModuleGitHubResponse`'s ok branch carries `headers`, and an `http_error`
  may.
- `WorkspaceContextService.list()` answers `ModuleWorkspaceListEntry[]`
  (each view plus `open`).

### Added

- **`module:bridge`**, the permission for the renderer → own `entry.main`
  bridge alone (`RendererHost.invoke` to the module's own `registerIpc`
  channels). Its consent line reads "Let its window code talk to its own
  background code", where `ipc:invoke`, which a module needed for the same
  thing, reads "Call any of the app's internal APIs … (broad scope)". The
  bridge accepts either, so an existing manifest keeps working; the
  `chat-companion` template, the docs and the smoke test use `module:bridge`.
- **`@sprintengine/module-sdk/testing`**, for testing a module in Node
  without the app:
  - `createFakeMainHost({ moduleId, permissions } | { manifest }, …)`: a
    `MainHost` with stateful fakes of every published service, held to the
    host's rules — storage's key pattern, absolute-root rule and 1 MB cap;
    chats with ownership, the preset ceiling, `commandId` receipts and
    `services.conversations.emitEvent`; scheduled agents (`fire`); companions
    (`respond`); secrets (https, origins, redaction); GitHub with scripted
    answers; workspaces (`setHydrated(false)` for the after-launch null). The
    permissions the host checks are refused as it refuses them
    (`permission_missing`, or a throw); disclosure-only ones used undeclared
    are listed in `undeclared`. `ipc.invoke` calls the module's channels as its
    renderer would (own channels, `module:bridge`, structured cloning) and
    `tools.call` its MCP tools as an agent would.
  - `createFakeRendererHost({ …, main? })`: records every registration,
    renders a registered door, modal, panel, settings section, top-bar item or
    nav entry to HTML, runs commands, and bridges `invoke` and `subscribe` to
    a fake main host.
  - `installTestingKit()`, `renderToHtml(node)`, and two more subpaths:
    `/testing/kit` (a stand-in for `/ui`, `/surface` and
    `@monaco-editor/react` whose components draw their props and children, so
    a door renders in Node) and `/testing/register` (for
    `node --import`, installing the kit before any test file loads).
  - The fakes cover every API above: the Backlog, usage and activity services
    (`services.backlog` / `usage` / `activity`, with their permissions
    checked); storage `list({ prefix })`, `getMany` and `watch`; GitHub
    headers, `ifNoneMatch`, read-only `graphql` and `download`; closed
    workspaces and git info; `getModuleAppState` / `watchModuleAppState`,
    `getModuleDataDir`, `getAssetPath` and `getSkillStatus` in main; and
    `toast`, `openExternal`, `moduleId`, the active workspace,
    `setSurfaceView`, the command context and notify `target` in the
    renderer, with stand-ins for the new kit components.
  - And the agent and conversation APIs: a text-generation fake
    (`services.textGeneration`, `agents:generate` checked, `busy` and
    `unsupported` as the host answers them); companion `tools` with
    `requestApproval` and `respondToApproval`; conversation `reply`,
    `create({ worktree })`, turn ids on turn events and `restore` for a
    chat a subscribe or follow was waiting for; scheduled-agent `name`,
    `tag`, `onRun` and run chats the module owns; `MainHost.listChatRuntimes`;
    and `openChat`'s `name`, `dedupeKey` and `chat:draft` rule.
- **`MODULE_SERVICE_REQUIREMENTS`** (with `moduleServiceRequirement`,
  `dependsOnReaches`, `MODULE_DEPENDENCY_CHAINS`): for each service a module
  may resolve, the permission it needs, the module that provides it, and
  whether the host checks it. The smoke test and the fakes read it.
- **Composable templates.** `sprintengine-module init … --with main,mcp,settings,door`,
  and `sprintengine-module add <part>...` in an existing project (`addModuleParts`
  and `listModuleParts` from `./scaffold`). A part copies its files and test,
  merges its entry, permissions and `dependsOn` into the manifest and
  `plugin.json`, adds its build script and dependencies, and wires its
  registration into `registerRenderer` / `registerMain`.
- **A TypeScript test pattern in every template.** `test/*.test.ts`, bundled by
  `npm run build:test` (esbuild, into the ignored `test/.build/`) and run by
  `npm test` with `node --test` and `--import @sprintengine/module-sdk/testing/register`,
  on any Node the SDK supports. Each template ships tests of its own.

### Changed

- **The scaffold's smoke test runs the module against the SDK's fake hosts**
  instead of a recorder that answered every call with a no-op. It checks
  permissions and `dependsOn` from `MODULE_SERVICE_REQUIREMENTS` (the old copy
  still named the removed automations service and never checked the workspace
  context or scheduled agents' `dependsOn: ["scheduled-agents"]`), and it
  renders everything the renderer registers, so a door that throws while
  rendering fails `npm run check`. `test/host-kit-fake.mjs` is gone; the
  templates add `react-dom` for the render.
- **`npm run build` writes `module/manifest.json` only when the file digests
  changed**, and signs again only when the signature no longer covers the
  manifest, so a rebuild of unchanged code leaves git clean. The build still
  records the digests (not only `dev:install`), because a GitHub install reads
  the committed manifest and refuses one that does not describe the committed
  `module/dist/`. `npm run build` runs `build:renderer` and `build:main` when
  they exist.
- **The extension-builder skill is kept once in a project**, in
  `.agents/skills/sprintengine-extension-builder/`; `.claude/skills/…/SKILL.md`
  is a pointer with the same name and description
  (`extensionBuilderSkillPointer`, `EXTENSION_BUILDER_SKILL_DIR`,
  `EXTENSION_BUILDER_SKILL_POINTER_DIR`). `npm run validate` fails when the
  pointer's front matter no longer matches, or, in a project with two full
  copies, when they differ.
- The `panel` and `top-bar-item` templates render outside a window: the panel
  inserts its stylesheet in `useInsertionEffect`, and both give
  `useSyncExternalStore` its server snapshot.

### Agents, conversations and scheduled agents

Additive: host API 1 still. Each item has a `host.supports(...)` answer, named
beside it.

#### Changed

- **A companion's structured run no longer approves its agent's tool calls.**
  `runStructured` takes `tools: 'none' | 'ask' | 'auto'`, default `'none'`:
  every approval the agent raises is denied, and the agent is told before the
  prompt that it has no tools. `'ask'` leaves approvals open for the person,
  relayed with the new `handle.respondToApproval({ requestId, decision })`
  (allowing needs `conversation:operate`); `'auto'` approves them all and
  needs `conversation:bypass` (refused without it). Companion sessions start
  on `manual`, so every tool asks. A module that relied on the old
  auto-approve passes `tools: 'auto'` and declares `conversation:bypass`.
  `engine.cli` also takes a chat runtime id (`claude-code`) beside a provider
  id (`claude-agent`). `companion-tools`.
- **`subscribe` and `follow` no longer throw `not_owned`** for a chat the host
  has not loaded yet (a saved chat at startup): they attach and deliver once
  it is known. A ref to anything not the module's delivers nothing. They throw
  only without `conversation:read` or for a malformed ref or cursor.
- **`openChat` drafts need only `chat:draft`.** `send: true` still needs
  `conversation:operate`.

#### Added

- **`turn_completed` carries `text` and `usage`.** `text` is the agent's last
  message of the turn; `usage` is `{ inputTokens, outputTokens,
cacheReadTokens, cacheWriteTokens }` summed over the turn, fresh input
  apart from the prompt cache's share, a count the runtime cannot report left
  out (`ModuleConversationTurnCompletedPayload`,
  `ModuleConversationTurnUsage`). Claude Code, Codex and ACP agents report
  them. `reply(ref, turnId?)` reads a finished turn's text off the transcript;
  `no_reply` joins the error codes. `conversation-replies`.
- **`getTextGenerationService(host).generate({ prompt, system?, model?,
maxOutputTokens?, json?, cli? })`**: one prompt answered by the person's own
  agent CLI (`claude-code` or `codex`; absent, the runtime and model they chose
  for Studio's text generation, else Claude Code) with no workspace or chat,
  as `{ ok, text, usage, model }` or a typed failure. `maxOutputTokens` is
  honoured by Claude Code and ignored by Codex, which has no output cap. New
  permission `agents:generate`. Each module gets two calls at once and eight waiting, and
  thirty a minute. `text-generation`.
- **`create({ worktree: { name? } })`** starts a chat in a fresh worktree of
  the project, in a workspace of its own; `worktree_unavailable` joins the
  error codes. `conversation-worktrees`.
- **`openChat({ name, dedupeKey })`**: the chat's title, and a key that
  focuses the chat this module already opened under it (`existing: true`)
  instead of opening another; `invalid_input` joins its failures. New
  permission `chat:draft`. `chat.open-options` (renderer).
- **`MainHost.listChatRuntimes()`**, the renderer's list from `entry.main`,
  with missing runtimes `available: false`. The runtime id is documented as
  the one id every `cli` takes. `chat-runtimes`.
- **Scheduled agents can be traced.** `name` (the sidebar's title) and `tag`
  (your own label) on `ScheduledAgent` and its draft (an update without them
  keeps them); `lastRun.agentId`; `onRun((agent, run) => …)`, which also hears
  a one-time schedule's run before it closes; and `scheduledAgentId` /
  `scheduledAgentTag` on a run's `ModuleConversationSummary`. The type docs
  say what happens to a missed time. `scheduled-agent-runs`.
- **`ScheduledAgent.pausedAt`**: when the person paused a scheduled agent in
  the app, absent while it runs. A paused one (or any, while the person has
  paused them all) has `nextRunAt: null`, starts nothing at its times, and
  does not make them up when resumed; `runNow` still runs it. Read-only to a
  module, and absent on an older host.

### Breaking: removed

- **The `automation` bundle component.** Automations became scheduled agents,
  which an extension creates at runtime rather than ships as a file. A
  `plugin.json` that declares `components.automation` no longer validates: the
  app refuses it at verify, download and install with the reason, and
  `plugin scaffold` no longer offers the kind. `MARKETPLACE_COMPONENT_KINDS` is
  `mcp`, `skills`, `module`.
- **Automations.** `registerAutomationTrigger`, `registerAutomationAction`,
  `getAutomationsService` and every `Automation*` type, the
  `automations.manage` permission, the `automations` host capability, the
  `automationsEnabled` command availability and the `automation-trigger`
  template. A module schedules work with scheduled agents instead (below):
  custom trigger and action kinds have no replacement, because a scheduled
  agent's only trigger is its schedule and its only action is starting a chat.

### Added

- **`context_handed_off`** joins `ModuleConversationEventType`: the chat was
  handed off to a fresh session of its CLI instead of being compacted. Its
  payload names the file its messages were saved to (`path`), the context the
  old session held (`preTokens`) and that the next message still carries the
  pointer to the file (`seedOwed`).
- **`turn_retrying`** joins `ModuleConversationEventType`: a model call in
  the turn failed and the provider will try it again. The payload carries the
  attempt, the attempt limit, the wait before it and the failure's category.
- **`side_question`** joins `ModuleConversationEventType`: a side question the
  person asked about the chat, kept with its answer once it was answered. Its
  payload carries the `question`, the `answer` (cut short where `truncated`
  says so) and the `requestId` it was asked under. It is never part of the
  agent's conversation, and a module that does not know it skips it.
- **Scheduled agents.** `getScheduledAgentsService(host)` creates, updates,
  removes, lists and runs the module's own scheduled agents — a prompt and a
  cron schedule, each run a new chat in the project — and tells the module
  when they change. Declare `scheduled-agents.manage` and
  `dependsOn: ["scheduled-agents"]`; `host.supports('scheduled-agents')` says
  whether the host in front of the module provides it.
  A scheduled agent's `permissionPreset` is any of the four modes a chat
  takes (`bypass`, `auto`, `manual`, `none`), or null to follow the person's
  choice at run time.
- **Conversation streams.** `host.supports('conversation-streams')` says the
  host takes both:
  - `follow(ref, cursor, onFrame)`: a snapshot, or only the events after a
    cursor (`afterSeq` and `generation`) the log can vouch for, then a
    `synchronized` fence, then live events (`ModuleConversationStreamFrame`).
  - `commandId` on `create`, `send`, `interrupt`, `respondToApproval`,
    `answerQuestion`, `resolvePlan`, `setPermissionPreset` and `setModel`
    (`ModuleConversationCommandOptions` for the ones that take options): a
    retry is answered with the first call's result and never carried out
    twice, and a retried `create` answers with the chat the first one made.
- **Typed answers.** `host.supports('conversation-requests')`:
  `answerQuestion(ref, { requestId, answers })` and
  `resolvePlan(ref, { requestId, decision: 'approve' | 'reject' })`, each
  refused for a request of another kind. On an older host `answerQuestion`
  answers through `respondToApproval`, as such a host took a question's
  answers, and `resolvePlan` is refused naming the capability.
- **CLI modes and allowed tools.** `host.supports('conversation-permissions')`:
  `permissionMode` beside the preset on `create`, `setPermissionPreset` and
  the summaries, and `allowedTools` on `create`, which needs
  `conversation:bypass`.
- The event, page, frame and decision types restate
  `@sprintengine/conversation-protocol` exactly; the drift guard pins them to
  the package. The SDK still has no dependencies.
- **Conversation controls.** `host.supports('conversation-controls')` says the
  host takes all of these:
  - `create` takes any of the four presets (`none`, `manual`, `auto`,
    `bypass`), and `ModuleConversationPermissionPreset` names all four.
  - `setPermissionPreset(ref, preset)` switches a conversation's preset from
    its next tool call, and `setModel(ref, modelId)` switches it to another
    model of the same agent runtime from its next turn: an id the runtime's
    picker lists, or `default`. Both answer with what is now in force and the
    runtime's `notice` when the change applies later than at once, and both
    move the conversation's record, so its next session starts on them.
  - `respondToApproval` takes a `decision`: `once`, `conversation` (allow
    requests of its kind for the rest of the conversation) or `deny`
    (`ModuleConversationApprovalDecision`). `approved` still works, as `once`
    or `deny`. No answer makes a permanent rule.
  - `ModuleConversationSummary.permissionPreset` names the preset a
    conversation runs on.
- **The `conversation:bypass` permission.** A module's conversations run no
  looser than `auto` unless its manifest declares it.

### Changed

- **`bypass` needs `conversation:bypass`.** A module that asks for `bypass`
  without declaring it gets `auto`, on `create` and on `setPermissionPreset`:
  lowered, not refused, and the answer names the preset in force. Before,
  `conversation:operate` alone started a conversation on `bypass`.
- **`voice-dictation` is retired.** The bundled voice dictation module is
  removed from the app, along with its top-bar control, its
  `voice-dictation.toggle` command and its settings section. The id stays in
  `BUNDLED_MODULE_IDS`, reserved, so no third-party module can install under
  it.

### Fixed

- **A kit tooltip goes away once its control has been used.** It opens on
  `:focus-visible` rather than any focus, and pressing the trigger or the app
  losing focus dismisses it. `TooltipChildProps` gains `onPointerDown`, which a
  glyph that forwards the tooltip's handlers to its host element now forwards
  too. A focus the pointer last steered (a dismissed surface handing focus
  back to the control that opened it) does not open it either.
- **`npm run keygen` on Windows.** The templates' `keygen` script wrote the key
  under `$HOME`, which `cmd.exe` (where npm runs scripts on Windows) does not
  expand. It passes `~/.sprintengine/keys/<id>.key`, and `keygen --out`
  expands a leading `~` to the home folder itself.

## 1.0.0-beta.0

The first beta of the contract 1.0 will ship: modules reach the
app's agents **as chats**, declare the host API they were built for, sign their
code as well as their manifest, and install from a folder, from GitHub or from
the marketplace. This entry covers everything since 0.5.0 and replaces the
unreleased notes that were kept while the contract moved; where those notes
described an API added and removed again before release (per-launch terminal
contributions, host-run Python), this release has neither.

The package was renamed with the app: it is `@sprintengine/module-sdk`, and a
module must change every import, including the `--external:` flags for
`@sprintengine/module-sdk/ui` and `@sprintengine/module-sdk/surface`.

### Breaking: removed

- **Terminal agents.** A module no longer launches, types into, watches or
  names agent terminals. Removed: `getAgentSessionService` with
  `ModuleAgentSessionService`, `ModuleAgentSessionRecord`,
  `ModuleAgentSpawnRequest`, `ModuleAgentSpawnResult` and
  `ModuleAgentExitEvent`; `RendererHost.spawnAgent`,
  `RendererHost.watchAgentSessions`, `RendererHost.registerAgentIdNamespace`
  and `RendererHost.listAgentRuntimes` with `ModuleSpawnAgentInput`,
  `ModuleSpawnAgentResult`, `ModuleAgentSessionView`,
  `AgentIdNamespaceDefinition`, `ModuleAgentRuntimeOption` and
  `ModuleAgentRuntimeModelOption`. Use the conversation service and
  `openChat` (below).
- **Permissions `ipc:agents` and `agents:session`.** Declare
  `conversation:read` / `conversation:operate` for chats and `mcp:tools` for
  gateway tools. A manifest that still lists either shows it as an
  unrecognised capability.
- **`MainHost.ipcMain`.** Register handlers with `registerIpc`.
- **Agent CLI plugins.** `validateCliPluginManifest`, `parseCliPluginManifest`
  and every `Cli*` manifest type leave the SDK: agent runtimes ship with the
  app, and nothing a user installs adds or replaces one. `cli` is no longer a
  `MarketplaceComponentKind`, and `plugin scaffold --component cli` is gone.
- **`BacklogItemView.kind`.** The host no longer guesses a plan kind. Read
  `item.type`, or `item.relativePath` for the file's format.
- **Vocabulary nothing produces any more:** `LifecycleState` loses `review`,
  `testing`, `product`, `changes_requested`, `recorded`, `approved_auto`,
  `done_unmerged` and `done_merged`, and `WorkspaceRunGlyphState` loses
  `review` (map onto `in_progress`, `needs_input` or `done`);
  `CommandAvailability` loses `sprintengineWorkspace`,
  `sprintengineHasArchitect`, `sprintengineFocusAgentVisible` and
  `sprintEngineEnabled`; `BacklogItemLink` loses `target.taskId` and
  `priorStatus`; `CliModelPickerButtonProps` loses `noneOption`;
  `McpConnectionMetadata` loses `sprintRunId`; `ActionContext.spawnAgent`
  loses `specialistId`.

### Breaking: changed

- **`engines.hostApi` is required** on a third-party manifest. A module
  without it, or built for a host API outside the app's supported range, is
  refused with a message saying which side to update. The CLI's `sign`,
  `verify` and `pack` check it too.
- **A module needs `files` to load.** `CapabilityManifest.files` maps every
  file the module ships (POSIX path → lowercase sha256, `manifest.json` aside).
  `sprintengine-module sign` writes it before signing, so the signature covers
  the code; `verify` and `pack` fail when the folder no longer matches. The app
  refuses a changed, missing or extra file as tampered, trusts a signed module
  by key only when it carries `files`, and binds a person's trust grant to a
  fingerprint that covers them. **Sign existing modules again.**
  `MarketplacePluginAuthoringManifest` omits `files`: a bundle's digests live
  per component.
- **`focusTab` takes `kind: 'chat' | 'file'`.** `'agent'` is gone; a chat is
  focused by its agent id.
- **`MainHost.registerMcpTools` requires `mcp:tools`**, and a third-party tool
  counts as changing state unless it declares `mutates: false`.
- **Automations run their agents as chats.** `ActionContext.spawnAgent` takes
  `model` (was `cliModel`) and `skills`, and resolves with the chat's
  `sessionId`; the run finishes when that chat's turn completes or fails.
  `AutomationRun.executionId` is now `AutomationRun.sessionId`.
- **A sidecar is a declaration.** The host lists a `registerSidecar` spec and
  spawns nothing; `SidecarSpec.kind` no longer suggests Python.
- **The previous app name is gone from every contract:** the import map
  answers only `@sprintengine/module-sdk`, the panel-command event is
  `sprintengine:panel-command`, the CLI binary is `sprintengine-module`, and
  the drop-in roots are `~/.sprintengine/modules` and `~/.sprintengine/plugins`.
- The package requires Node 22.15 or newer, as the templates do.

### Added

- **Host API version.** `HOST_API_VERSION` (1), `HOST_API_MIN_SUPPORTED` (1),
  `checkHostApiCompatibility`, `HostApiCompatibility`, and
  `CapabilityManifest.engines`. Both hosts carry `hostApiVersion` and
  `supports(capability)` with the `HostCapability` names `conversations`,
  `chat.open`, `companion-agents`, `automations`, `secrets`, `github`,
  `storage`, `mcp-tools`, `skills`, `module-assets` and `notifications`.
- **Chat conversations.** `getConversationService(host)` creates, sends to,
  steers, interrupts, approves for, stops, subscribes to, replays, lists and
  watches the chats a module owns — only its own. Types:
  `ModuleConversationService`, `ModuleConversationCreateInput`,
  `ModuleConversationEvent`, `ModuleConversationEventType`,
  `ModuleConversationRef`, `ModuleConversationSummary`,
  `ModuleConversationStatus`, `ModuleConversationImageAttachment`,
  `ModuleConversationPermissionPreset`, `ModuleConversationErrorCode`,
  `ModuleConversationResult`. Permissions `conversation:read` and
  `conversation:operate`.
- **Opening a chat for the person.** `RendererHost.openChat` (a drafted prompt
  by default, `send: true` to send it) and `RendererHost.listChatRuntimes`,
  with `ModuleOpenChatInput`, `ModuleOpenChatResult` and
  `ModuleChatRuntimeOption`.
- **Brokered credentials.** `getSecretsService(host)` (permission `secrets`):
  a stored value only ever leaves the host inside a request to an https origin
  it was stored with. `getGitHubService(host)` (permission `github`): the GitHub
  API with the person's sign-in, token never shown. Types:
  `ModuleSecretsService`, `ModuleSecretFetchInit`, `ModuleSecretFetchResult`,
  `ModuleSecretsError`, `ModuleGitHubService`, `ModuleGitHubRequest`,
  `ModuleGitHubResponse`.
- **Opening a module's own surfaces.** `RendererHost.openGlobalSurface(id)` and
  `RendererHost.openModalSurface(id)`; each opens only a surface the calling
  module registered.
- **Async registration.** `RegisterMain` and `RegisterRenderer` may return a
  promise; the host waits for it (bounded) and fails the module alone on a
  rejection.
- **Templates and `sprintengine-module init`.** Eleven starter projects
  (`blank`, `panel`, `global-surface`, `top-bar-item`, `settings-section`,
  `workspace-type`, `backlog-action`, `file-action`, `mcp-tools`,
  `automation-trigger`, `chat-companion`), each building, testing and
  side-loading out of the box, with `plugin.json` at the project root pointing
  at `module/`. `@sprintengine/module-sdk/scaffold` exports the scaffolder
  (`scaffoldModuleProject`, `listModuleTemplates`).
- **The `sprintengine-extension-builder` skill**, shipped in the package and
  copied into every scaffolded project, for the agent that builds the
  extension.
- **File digests for tooling:** `ModuleFileDigests`,
  `validateModuleFileDigests`, `compareModuleFileDigests` and
  `isPackExcludedPath` from the root; `computeModuleFileDigestsSync` and
  `moduleFileDigestIssuesSync` from `./signing`.
- **Renderer contributions:** `registerFileAction` (Files-tree actions),
  `registerNotificationActionProvider` (Open actions for bell rows),
  `registerDoorBadge` (a row's waiting count), and on
  `WorkspaceTypeDefinition` `hiddenFromRail`, `createLabel`, `RowMark`,
  `rowActions` and `openOnFirstLoad`, with `RendererHost.openWorkspace(typeId)`.
- **Packaged web runtimes.** `RendererHost.getAssetUrl` serves an installed
  file from a stable, private `studio-module:` origin.
- **Automations provider metadata.** `label`, `glyph`
  (`AUTOMATION_PROVIDER_GLYPHS`), `summary`, and a trigger's `pairsWith`.
- **Sidecar handles.** `registerSidecar` returns a `SidecarHandle`
  (`start`, `stop`, `status`), with `SidecarRunState`, `SidecarStartOptions`
  and `SidecarRuntimeStatus`.
- **UI kit:** `PanelHeader`, `LifecycleGlyph`'s `style`, `SegmentedControlItem`'s
  `badge`, and the button and input prop building blocks (`ButtonBase`,
  `SizedButtonProps`, `ButtonComponent`, `SharedInputProps`) are exported.
- `CompanionAgentEvent.seq`.

### Behaviour

- `RendererHost.invoke` routes to any module that declares `ipc:invoke`.
- Backlog item actions render in the row's menu and the detail header's
  More-actions menu, ordered by `order`.
- A new renderer-only module loads as soon as it is trusted; `entry.main` and
  updates to loaded code still take a restart.
- A third-party module resolves only the services the SDK publishes.

## 0.5.0 — 2026-09-10

- **An MCP tool can say that it writes.** `McpToolRegistration.mutates?: boolean`.
  The Studio gateway used to classify mutations from a table of core tool names,
  which a module's tool could never be in — so a module tool that wrote to disk
  was served to a remote caller holding only the read scope, and left no audit
  entry. Declare `mutates: true` and the gateway requires `<family>:operate`
  from a tailnet caller and records every call, refusals included. Omitted means
  a read, as before.
- **The host's UI kit, door shell and Monaco are bridged to modules**
  (Reviews-extraction ruling D6, 2026-09-10). A module that wanted to look like
  the app had two options, both bad: re-implement the chrome a shade off, or
  bundle a second copy of React-dependent components and break hooks. Two new
  subpath entry points now publish the app's own pieces —
  `@sprintengine/module-sdk/ui` (`GhostButton`, `OutlineButton`, `PrimaryButton`,
  `Banner`, `Drawer`, `EmptyState`, `Field`, `Input`, `Textarea`,
  `InlineNotice`, `KbdChord`, `LifecycleGlyph`, `LinkButton`, `RowButton`,
  `Section`, `SegmentedControl`, `Select`, `Spinner`, `StatusDot`,
  `TruncatedText`, `CliModelPickerButton`, `FOCUS_RING_CLASS`) and
  `@sprintengine/module-sdk/surface` (`GlobalSurfaceShell`, `useSurfaceBackNav`,
  `SurfaceRail`, `SurfaceCanvasState`) — alongside `@monaco-editor/react`,
  which the host has always shipped and now answers for modules too. All three
  join `react` and friends in the import map the host installs before it
  evaluates an `entry.renderer` bundle, so there is one React, one Monaco and
  one kit in the process.

  Both subpaths ship TYPES ONLY: their runtime is a stub that throws
  `"@sprintengine/module-sdk/ui is provided by the host at runtime; mark it
external in your bundler"`, so forgetting the external is a loud failure at
  load rather than a silent second React. Add
  `--external:@monaco-editor/react --external:@sprintengine/module-sdk/ui
--external:@sprintengine/module-sdk/surface` to your bundle.

  Two things this does NOT give you. Tailwind utility classes written inside a
  module compile to nothing — the app's Tailwind build scans app source only —
  so a module that writes its own classes must ship a utilities-only stylesheet
  (README shows the four-line entry). And the published list is short on
  purpose: it is a versioned contract pinned in both directions by the drift
  guard, so a component that is not on it is cheaper copied into your module
  than frozen here forever.

- **A modal surface contributes the row that opens it** (D7, 2026-09-10).
  `ModalSurfaceDefinition.launcher = { label, letter, Glyph }` puts your
  surface in the workspace pane's kind list — the strip's "+" menu and the
  pane's empty-state launcher, beside Browser, Terminal, Files, Diff, Git and
  Backlog. It is the one trigger the shell draws for a modal, and it exists
  because Reviews was hard-coded into that list: the entry above says
  "contribute that trigger yourself", which a module reaching for the pane
  could not do. `letter` must be exactly one character (uppercased for you) and
  a malformed launcher is a registration error. The shell's own kinds win a
  letter collision, as does an earlier-registered module: the losing row keeps
  its label and glyph and simply has no shortcut, rather than taking a key the
  person already knows.

- **A modal body is told which workspace opened it.** `Component` is now
  `ComponentType<{ workspaceId?: string }>` (`ModalSurfaceComponent`), and the
  shell passes the workspace its opener acted from — for a pane row, the
  workspace the row was picked in. A modal floats over the window rather than
  mounting inside a workspace card, so it had no way to know what it was acting
  on but "the active workspace", which can change under an open modal. A
  zero-prop component still satisfies the type, so an app-level surface needs
  no change.

- **The open workspaces, not just one.** `RendererHost.listWorkspaces()` and
  `watchWorkspaces(cb)` return the same `ModuleWorkspaceView` rows
  `getWorkspace` resolves, for a surface that is not mounted inside any one
  workspace and so has no id to ask about. The watch fires once with the
  current list, then on change (deduped by value). Declare
  `ipc:workspace-read`. Empty — never a throw — before the shell wires
  workspace state.

- **`RendererHost.watchColorScheme(cb)`** reports the app's resolved
  `'light' | 'dark'` immediately and on every change (an explicit theme switch,
  or an OS switch while the preference follows the system). For a themed
  runtime you HOST and must hand a concrete value — Monaco's base theme, a
  chart palette. Ordinary module UI should keep reading `THEME_TOKENS` and
  re-skin without JavaScript. New published type: `ModuleColorScheme`.

- **`watchAgentSessions` takes `undefined` for "every workspace"**, narrowed to
  the agent-id namespaces your module claimed with `registerAgentIdNamespace`.
  A module whose `entry.main` spawns agents without a window's knowledge had no
  workspace id to watch and no way to follow them; this is that watch. Claim no
  namespace and the unscoped call reports an empty list — it is never a window
  onto other modules' sessions. A workspace id behaves exactly as before.

- **`listAgentRuntimes()` answers what a picker needs.**
  `ModuleAgentRuntimeOption` widens from `{ id, label }` to
  `{ id, label, available, models, isDefault }` (`models` being
  `ModuleAgentRuntimeModelOption[]` — the manifest, discovered and user-added
  ids merged, exactly the rows the shell's own model picker shows). A module
  building a CLI + model picker previously had ids and labels and nothing else
  to preselect or disable with.

- **`THEME_TOKENS` gains `--motion-normal` and `--motion-ease`** — the app's
  standard transition duration and easing, guaranteed in every theme by the
  same per-theme repo gate as the rest. Use them as a pair
  (`transition: opacity var(--motion-normal) var(--motion-ease)`) so module UI
  moves at the app's pace instead of inventing its own.
- **`plugin scaffold` and `plugin sign` write components in canonical order,
  and print the `provides` array to paste.** A registry entry's `provides` must
  equal the component kinds the app derives from the bundle, and the app derives
  them by filtering `MARKETPLACE_COMPONENT_KINDS` (`mcp, skills, module, cli,
automation`) — so an author who typed `--component cli --component mcp`, or who
  hand-wrote `plugin.json`, read one order out of their own file and the
  downloader computed another. The mismatch surfaced as a registry-mismatch
  failure on the user's machine, naming two lists that look the same. Both
  writers of `plugin.json` now key `components` canonically before the manifest
  is signed, and `plugin scaffold`, `plugin sign` and `plugin verify` each end
  with a `Registry entry "provides": [...]` line that is the exact array the
  registry entry needs.
- **Agent sessions: a module can own an agent TERMINAL** (`getAgentSessionService(host)`,
  new scope `agents:session`). A module's `entry.main` had two doors to an agent
  and neither fits a long-lived working one: the companion service drives a
  conversation-runtime session (no pty, no tab, no CLI of the user's choosing),
  and `ipc:agents` discloses a renderer surface main-side code cannot reach.
  The third door is the one the in-tree review guide always actually used — an
  ordinary agent terminal, spawned in the workspace the module's surface was
  opened from, under the user's CLI, permission default, runtime overrides, MCP
  and knowledge graph, with a skill attached at spawn. `spawn` (fresh, or
  `reused: true` when a live session already answers to the same agent id),
  `send`, `kill`, `setReapExempt`, `onExit`, `list`. New types:
  `ModuleAgentSessionRecord`, `ModuleAgentSpawnRequest`, `ModuleAgentSpawnResult`,
  `ModuleAgentExitEvent`, `ModuleAgentSessionService`.

  Scoping is by agent-id prefix: name your agents `${agentIdPrefix}${agentIdKey}`
  under a namespace you registered, and `list()` answers for those and nothing
  else. Every method checks `agents:session` at runtime — the third scope that
  is genuinely gated, alongside `ipc:invoke` and `agents:companion`.

  _Known limitation._ Agent-id namespaces are registered on the RENDERER host and
  main holds no mirror of that registry yet, so main cannot verify that a prefix
  is one you registered. Until it can, a prefix is validated as non-empty and
  ownership falls back to "prefixes this module has spawned under in this
  process" — sound (no module can reach another's agents) but forgotten across a
  restart, so `list()` may under-report sessions spawned before one.

- **`WorkspaceContextService.list()`.** `WorkspaceContextToken` could resolve one
  workspace id and had no way to enumerate them, so an MCP tool a module
  contributes — which runs with no window and no renderer to ask — could not
  answer "which project roots are open". `list(): Promise<ModuleWorkspaceView[]>`
  is the main-side twin of `RendererHost.listWorkspaces`.
- **A module can ship its own skills** (`MainHost.registerSkills`,
  `MainHost.ensureSkillInstalled`). Skills used to be a closed set compiled
  into the app, so a module that wanted an agent to run with its own skill had
  no way to say so — it could spawn an agent and name a skill that was never
  copied anywhere. `registerSkills([{ id, sourceDir, targetPolicy,
description }])` hands the host a directory inside your module root
  (resolved and containment-checked; a rootless bundled module passes an
  absolute path) and the host then treats it exactly as it treats its own:
  same check-first install, same managed manifest, same `'all-native'` fan-out
  into every installed CLI's native skill directory, and the same resolution
  at the agent-launch boundary. Ownership matches `registerMcpTools` — an id a
  built-in or another module holds throws, the batch is validated before one
  skill of it lands, and unloading the module unregisters its skills.
  `ensureSkillInstalled(workspaceRoot, skillId)` pre-installs one on demand
  and never throws; an id nothing answers to now returns
  `{ ok: false, status: 'unknown-skill' }` (and is logged by the app's launch
  path) where it used to be a silent no-op. New mirrored types:
  `ModuleSkillRegistration`, `ModuleSkillTargetPolicy`,
  `EnsureSkillInstalledResult`.

- **A door surface names and places itself** (Extensions drawer ruling,
  2026-09-05). `GlobalSurfaceDefinition` was `{ id, Component }` while the host
  grew five presentation fields around it, so an SDK module could register a
  door and then have no way to say what it is CALLED — the shell's chrome fell
  back to a capitalised id. All five are mirrored now, all optional, and a door
  that draws its own row through `registerSidebarNavEntry` may still omit every
  one: `label` (the drawer row's name, the bar's fallback title, the "not
  installed" explainer's heading), `Icon` (the glyph any chrome that names the
  surface draws), `onOpen` (runs just before a PLAIN open — a rail glyph, a
  drawer row, a history step — for discarding stale deep-link latches),
  `views` (several drawer rows for one surface that is several destinations to
  the person, each with its own label, glyph and `open()`), and `railPlacement`
  (`'sidebar'`, the default, replaces the app sidebar's column for the length of
  the visit; `'inline'` renders your rail beside your own canvas and leaves the
  column alone — right when the column already holds the navigation that reached
  you). New mirrored types: `SurfaceIconComponent`, `SurfaceViewDefinition`,
  `SurfaceRailPlacement`.

- **`roadmap` leaves `BUNDLED_MODULE_IDS`.** The app retired the module when
  Horizon did and the SDK's copy of the reserved list did not follow, so the
  SDK went on telling third parties that an id nothing ships was unclaimable.
  Caught only now because the drift guard's type pins were failing first and
  the runtime assertion below them never ran.

- **Modal surfaces no longer get a trigger, and the docs stop promising one**
  (Extensions drawer ruling, 2026-09-05). The 2026-09-01 entry below says the
  shell renders your trigger as a glyph button in the sidebar footer's settings
  cluster. It does not: that ruling was reversed four days later — every
  destination the shell's own chrome offers is a DOOR again, and the cluster
  went with it. A modal surface is now reached from inside the content it floats
  over (a pane launcher, a row action, a notification's Open), which is the
  shape a modal is actually for; contribute that trigger yourself and call
  `openModalSurface(id)`. `order` and `Icon` are the fields the retired cluster
  read and are **optional** as of this change — nothing renders them — kept so a
  module that already declares them still compiles.

- **Modal surfaces** (doors→modals, 2026-09-01). A new contribution kind beside
  the door pair: `registerModalSurface({ id, order, label, Icon, onOpen?,
Component })` mounts your zero-prop body in the shell's modal shell (workbench
  width, flat darkening scrim — never a backdrop blur, terminals render at 60fps
  behind it — focus trap, Escape/scrim close) and renders your trigger as a
  glyph button in the sidebar footer's settings cluster, tooltip and accessible
  name from `label`. Trigger and mount gate on your module's enablement, no
  reload. `onOpen` runs just before a plain trigger open, for discarding stale
  deep-link latches; deep-link openers bypass it. The shell's own Settings,
  Plugins (né Extensions), Automations and Design surfaces are the first
  consumers. New mirrored types: `ModalSurfaceDefinition`,
  `ModalSurfaceIconComponent`.

- The four module-boundary surfaces. Each was discovered separately by
  a task trying to put a door behind a real module boundary; they are published
  together so a contribution API does not grow four subtly different escape
  hatches for the same problems.

  - **A module-owned event channel.** `MainHost.emit(topic, payload?)` pushes to
    `RendererHost.subscribe(topic, cb)` — the subscribe verb the request/response
    bridge (`RendererHost.invoke`) does not have, and without which a module's
    renderer half cannot learn that its main half finished something. Identity is
    stamped from the emitting host's scope, so only your module's subscribers see
    it and you can never emit as another module. Delivery: fan-out to every open
    window, FIFO per module, **no replay** (an event emitted with no window open
    is dropped — events are signals, so keep the durable answer readable through
    an IPC channel and let the event say "read it again"), and **no flood
    bound** (unlike `notify`, dropping one would make a subscriber wrong).
    Delivery pauses while your module is disabled and resumes on re-enable; the
    returned closure unsubscribes. `subscribe` before the shell wires the source
    is a working no-op, never a throw. New mirrored type: `ModuleEventEnvelope`.

  - **App-level module state on `RendererHost`.** `getModuleAppState<T>(key)` /
    `setModuleAppState(key, value)` / `watchModuleAppState(cb)` — the scope above
    `getWorkspaceModuleState`, for state that belongs to your module rather than
    to a single workspace: remembered defaults, the last thing the user opened.
    It is renderer-side and **synchronous** on purpose: these values are read
    inside render, and routing them through the `entry.main`
    `ModuleStorageService` would change render timing (an async hydration flashes
    a default before the remembered value lands). Scoped to your module, persists
    with app settings, survives a disable/enable cycle, and shares a keyspace
    with your contributed Settings section's values — which are app-level module
    state by another name. `undefined` read / `false` write mean "not set" and
    "not stored", never a deletion signal. Pair `get` + `watch` with
    `useSyncExternalStore` for a reactive read. Disclosure: `storage`.

  - **Module-owned agent-id namespaces.**
    `RendererHost.registerAgentIdNamespace({ prefix, label })` claims every agent
    id starting with `prefix` for your module, and names what the shell calls
    those sessions where no workspace claims them. A module that spawns agents
    outside a window's knowledge — a background guide, a companion — owned ids
    the shell previously had to recognise by importing the module's own
    predicate. Keep the prefix distinctive and terminated (`'review-guide-'`, not
    `'review'`); a prefix overlapping one another module already claimed is a
    registration error. The shell gates resolution on live enablement.
    Disclosure: `ipc:agents`. New mirrored type: `AgentIdNamespaceDefinition`.

  - **An async create hook on `WorkspaceTypeDefinition`.**
    `createWorkspace(request, host)` lets a type own its whole create action when
    creating it is orchestration rather than a layout choice — probe a source,
    materialize it on disk, roll back on failure. `createTemplate` stays
    synchronous and keeps answering only "what layout?". Resolve to mean
    "created, close the hub"; reject to leave the hub open with the create still
    available. The host lends exactly two capabilities: `createWorkspace()` mints
    the row (running your `createTemplate`) and `removeWorkspace(id)` takes it
    back, so a create that fails after minting leaves no empty workspace behind.
    `request.setStepValue` writes into your creation step's value, which is where
    a failed hook reports — your step owns that page's body. Absent ⇒ the hub
    creates from `createTemplate` directly, unchanged. New mirrored types:
    `WorkspaceTypeCreateRequest`, `WorkspaceTypeCreateHost`.

- Top-bar items on `RendererHost`:
  `registerTopBarItem({ id, order, Component })` contributes a control to the
  app's top-bar title-strip cluster. The `Component` is zero-prop and
  self-contained — state, tooltip, action — eager or `React.lazy()`
  (`TopBarItemComponent`); the bar filters by your module's live enablement
  and orders contributed items by `order` (ties on id), so a module toggle
  adds/removes the control without a reload. Duplicate ids are a registration
  error naming the owner. The top bar is dense: contribute a single compact
  control (an icon button), not a cluster. First consumer: the bundled
  voice-dictation module's mic button. Also removed `voiceDictationEnabled`
  from `CommandAvailability` — the voice toggle is a module command now
  (`voice-dictation.toggle`); module commands gate on enablement through the
  contribution list, not a shell availability enum entry.

- MCP tool contributions on `MainHost`:
  `registerMcpTools(tools: McpToolRegistration[])` puts agent-facing MCP tools
  on SprintEngine's always-on Studio gateway, owned by your module's id the way
  IPC channels are. A tool name another module already registered is a
  registration error and the whole batch is rejected (no partial
  registration). Availability follows your module's live enablement at the
  gateway: while the module is registered but disabled the tools stay listed
  on `tools/list`, and `tools/call` answers a normal MCP tool result carrying
  an actionable "enable it in Settings → Modules" error instead of running —
  toggling needs no app restart, and connected clients are nudged with
  `notifications/tools/list_changed`. Tools of a module that never loaded are
  not listed. New mirrored types: `McpToolRegistration`, `McpToolResult`,
  `McpConnectionContext`, `McpConnectionMetadata` (all exact-identity
  drift-guarded). Keep JSON-Schema array fields arrays end to end.
  Disclosure: an MCP tool is agent-reachable capability — declare
  `ipc:agents`.

- Global door surfaces on `RendererHost`:
  `registerGlobalSurface({ id, Component })` publishes the full-page surface
  behind a sidebar nav entry with the same id. A global surface is a
  first-class, instance-global extension point: no workspace type, panel, or
  project scope is required to own a top-level door. `Component` is zero-prop,
  eager or `React.lazy()` (`GlobalSurfaceComponent`). The shell gates the
  mount on your module's live enablement — while the module is uninstalled or
  disabled it renders an explicit "not installed" door (name, one sentence,
  one CTA into Extensions) and never clears the user's persisted spot, so
  reinstalling lands them back on the door. An id already claimed by another
  module is a registration error, reported as a module load error that gates
  off the failing module's other contributions.

- Per-module workspace state on `RendererHost`:
  `getWorkspaceModuleState<T>(workspaceId)` /
  `setWorkspaceModuleState(workspaceId, state)` — your module's own durable
  entry in the workspace's per-module state bag, scoped to the calling module
  by the host. Entries persist with the workspace registry and sync across
  windows like built-in workspace fields; keep them JSON-serializable.
  null/undefined removes the entry. Read resolves `undefined` and write
  reports `false` when the workspace id is unknown or the shell hasn't wired
  workspace state yet (early boot) — retry later; neither is a deletion
  signal and neither throws. Disclosure: `storage`. The accessor pair is the
  pinned shape (exact-identity drift-guarded); no watch variant yet — re-read
  on render until a consumer motivates one.

- Live runtime surfaces on `RendererHost` (the extraction blocker
  set): `watchAgentSessions(workspaceId, cb)` — read-only session views
  (`ModuleAgentSessionView`: sessionId/agentId/name/kind/system/executionId/
  isLive, enum-ish fields widened to string), snapshot then deduped change
  events; `spawnAgent(input)` — spawns through the app's SHARED session
  runtime (never a bespoke PTY) with structured failures
  (`unknown_workspace`/`missing_folder`/`unknown_runtime`/`spawn_failed`)
  and adds the agent's layout tab; `focusTab({ kind: 'agent' | 'file' })`;
  `listAgentRuntimes()` — ids + labels from the shell's availability-
  filtered CLI catalog (no plugin internals);
  `watchWorkspaceFile(workspaceId, relativePath, cb)` — debounced content
  watch (null = file absent), absolute/escaping paths reject with a named
  cause; and `getWorkingRoot(workspaceId)` — the _effective working root_
  (`ModuleWorkspaceView.folderPath` stays the durable primary checkout;
  worktree-backed workspaces do live work under a worktree, and the file
  watch, spawn cwd, and file-tab focus all resolve against that root).
  Every method fails with a named cause when agent runtime is unavailable
  (unwired shell vs the Agent Runtime module disabled are distinct causes).
  Disclosures: `ipc:agents` (sessions/spawn/focus),
  `filesystem:read-workspace` (file watch), `ipc:workspace-read`
  (working root).

- Module-owned workspace-creation config steps:
  `WorkspaceTypeDefinition.creationStep` —
  `{ id, heading, description?, Component, isReady?, blockedHint? }`, one
  step per type in v1. The hub renders the step as the flow's one config page
  after the shared name/folder fields; `Component` receives
  `{ value, setValue }` (`WorkspaceCreationStepProps`); `isReady(value)`
  gates the Create button and `blockedHint` is the footer hint while it is
  false. The collected value arrives in the new optional
  `createTemplate(context?: WorkspaceTypeCreateContext)` argument
  (`{ stepValue?: unknown }`) — the shell holds it for the pane's lifetime
  only and persists nothing. A throwing step component degrades to the
  type's zero-config create with an inline notice; it never blocks the hub.

- Workspace supervisors + sidebar run glyphs published on
  `WorkspaceTypeDefinition`: `supervisors` (render-nothing background
  components; scope `'global'` = one instance in the primary window while the
  module is enabled, `'all-windows'` = one per window; mounted inside a crash
  boundary and a display:none host) and `deriveRunGlyph(workspace)` (sync
  sidebar status — `{ state, live, label }` with `state` from the stable
  `WorkspaceRunGlyphState` subset; input is the minimal `{ mode }` view; the
  mode's own provider wins the dispatch; return null for "no run signal").
  Both were v1 narrowings; extraction makes them load-bearing (an auto-run IS
  a supervisor; the calendar benchmark's "2 scheduled today" badge needs the
  glyph slot).
- Module command scopes + availability: `CommandScope` and
  `CommandAvailability` are open at the type level (`(string & {})`) — the
  shell derives a module's `panel:<moduleId>` scope from the workspace-type
  registry and activates it while a workspace of that module's mode is
  active. `ModuleCommandDefinition.availability` now also accepts a predicate
  over the published `ModuleCommandContext`
  (`{ activeWorkspaceId, activeWorkspaceMode }`) — "offer this only when…"
  without a shell enum change; predicate commands fail closed when no context
  is wired. Panel-targeted dispatch stays the module bus pattern (a
  `sprintengine:panel-command` CustomEvent from the command's `run()`), now the
  documented convention. In-tree proof: Switchboard/Watchtower's built-in
  commands are registered through this path.
- Per-module, per-workspace storage: `getModuleStorage(host)` →
  `{ get, set, delete, list }` scoped to your module, with host-owned file
  placement (workspace `.sprintengine/modules/<moduleId>/<key>.json`, or
  per-user app data for global keys). JSON values with a 1 MB cap, keys
  `^[a-z0-9][a-z0-9._-]{0,63}$`, atomic write-then-rename, honest errors
  (`invalid_key` / `invalid_value` / `value_too_large` /
  `invalid_workspace_root` / `io_error`; a corrupt record reads as
  `io_error`, never silently missing). New `storage` disclosure permission.
  Main-side only in v1 — renderer access rides the module's own
  `host.invoke` channels.
- `BacklogItemLink` mirror caught up with the app: `target.taskId?` (the task
  inside a run target that owns the item), `priorStatus?` (item status to
  restore if the linked work is abandoned), and the `pending` value in
  `BacklogItemLinkStatus`.
- Workspace context resolution (id → root/name/mode): renderer
  `RendererHost.getWorkspace(workspaceId)` and main-side
  `WorkspaceContextToken` (`core.workspace-context`, always-on) both resolve a
  read-only `ModuleWorkspaceView` (`{ id, name, folderPath, mode }`). Unknown
  ids resolve `null`, never a throw. Disclosure permission:
  `ipc:workspace-read`. Replaces deriving the workspace root from Backlog item
  paths or drop payloads.

## 0.4.0 — 2026-07-07

Calendar-class workspace parity: a module's renderer can now reach its own
`entry.main` (IPC bridge), create and observe real automations (scoped
service + one-shot `at` cadence), enumerate and watch the Backlog, accept
Backlog/Files drags, and style against published theme tokens.

- File-drop drag-and-drop contract: `SPRINTENGINE_FILE_DROP_MIME`,
  `FileDropPayload`, `setFileDropData`, `hasFileDropData` (the dragover-safe
  presence check), and the null-safe `readFileDropPayload` (missing entry,
  bad JSON, unknown version, or invalid shape ⇒ `null`, never a throw; file
  entries are rebuilt, dropping unknown properties). Backlog-panel and
  Files-tree drags are now a supported module surface, drift-guarded against
  the app implementation.
- Theme token contract: `THEME_TOKENS` + `ThemeToken` publish the CSS
  custom-property names guaranteed present in every app theme (chrome,
  border, text, accent, and semantic tone families). Names only — values are
  theme-specific and retuned freely. A repo gate verifies presence per theme.

- Backlog read API on `RendererHost`: `listBacklogItems(workspaceId)` and
  `watchBacklogItems(workspaceId, cb)` expose the workspace's Backlog as
  read-only `BacklogItemView`s, backed by the same shared scan + watcher the
  Backlog panel uses. `watch` fires with the current snapshot, then on every
  change; unsubscribe via the returned closure. Declare the `backlog.read`
  disclosure permission. Both methods fail with a named cause when the
  backlog module is disabled or absent.

- `ScheduleTriggerConfig` gains the one-shot `at` cadence:
  `{ type: 'at', datetime: 'YYYY-MM-DDTHH:mm' }` — local wall-clock resolved
  in the config's `timezone` (seconds optional and ignored; a trailing
  `Z`/offset is rejected). Fires exactly once; after the fire time the
  automation stays listed with no upcoming run. A wall-clock inside a DST
  spring-forward gap resolves to the first instant after the gap, matching
  daily/weekly.

- Scoped Automations service: `getAutomationsService(host)` returns a
  `ModuleAutomationsService` with owned CRUD (`create`/`update`/`delete`/
  `list`/`listRuns`) and ownership-filtered `onRunEvent`. New mirrored types:
  `AutomationDefinition`, `AutomationDefinitionDraft`,
  `AutomationDefinitionPatch`, `AutomationsRunEvent`,
  `AutomationRunEventStatus`, `AutomationRunEventTrigger`,
  `ModuleAutomationsError`, `ModuleAutomationsResult`. Every method returns a
  structured result (`invalid_workspace` covers roots the app does not have
  open); writes require the workspace folder to be open in the app.
  `AutomationDefinition` gains `ownerModuleId` (stamped server-side;
  module-created automations show a "via <module>" attribution in the panel,
  and open panels refresh live when a module writes). New
  `automations.manage` disclosure permission.

- `RendererHost.invoke(channel, payload?)`: renderer→module-main IPC bridge.
  A module's renderer code can now call channels its own `entry.main`
  registered via `MainHost.registerIpc`. Channels must be `<moduleId>:`-
  prefixed; the host routes only to third-party-owned channels whose module
  declares `ipc:invoke`. Refused invokes reject with an Error carrying a
  structured `code` (new exported type `ModuleBridgeRefusalCode`). A
  contract, not a security boundary — trust gating remains the boundary.

- Licensed MIT (`LICENSE` added, `license` field set, included in published
  files). Permits building and selling modules, including closed-source;
  covers this SDK package only, not the SprintEngine app or marketplace terms.
- New Automations provider authoring surface:
  `registerAutomationTrigger`, `registerAutomationAction`, provider/context
  types for trusted modules that declare `dependsOn: ['automations']`.
- `BUNDLED_MODULE_IDS` now includes `automations`, matching the app reserved-id
  set.
- `BacklogItemLink.type` now includes `agent`, matching the app's
  lifecycle-neutral working-agent links.
- Three additive Backlog disclosure scopes — `backlog.read`, `backlog.write`,
  `backlog.link.open` — added to `CapabilityPermission` and
  `KNOWN_CAPABILITY_PERMISSIONS`. Install-time disclosure vocabulary only (no
  runtime enforcement), consistent with the existing `ipc:*` tiers.

## 0.3.0 — 2026-06-15

BYO-CLI plugin authoring and programmatic workspace creation.

- New CLI plugin authoring surface: `CliPluginManifest` (the `plugin.json`
  contract for adding an agent CLI), `validateCliPluginManifest` /
  `parseCliPluginManifest`, and the supporting token types (`CliLaunchSpec`,
  `CliResumeSpec`, `CliPromptInjection`, `CliCompletionSpec`, `CliCapabilities`,
  `CliMcpConfigSpec`, `CliModelSelectionSpec`, `CliSkillIntegration`,
  `CliSkillInstallTarget`, `CliSkillInvocation`, …). A CLI plugin is a folder
  dropped into `~/.sprintengine/plugins/<id>/`, or installed from
  Settings → Agents → "Install CLI from folder".
- `validateCliPluginManifest` is the **single source of truth** for CLI
  manifest validation: the SprintEngine app loads a `plugin.json` by delegating to
  it (no separate in-app copy), so the authoring contract and the loader cannot
  drift. As part of consolidating the two former copies, `version` is now
  required to be a positive integer (the app previously accepted any number).
- New `WorkspaceService` + `WorkspaceServiceToken`: resolve with
  `host.requireService(WorkspaceServiceToken)` from `entry.main` to create a
  workspace programmatically. The creation runs the same renderer flow as the
  UI and is confirmed on the workspace-sync bus before it resolves.
- `CommandAvailability` mirror synced with the app (`diagnosticsEnabled`).

## 0.2.0 — 2026-06-11

Signing toolchain for module authors.

- New `sprintengine-module` CLI (`bin`): `keygen` (ed25519 PKCS#8 PEM keypair),
  `pack` (validate + assemble an installable module directory; excludes
  node_modules, .git, and key material), `sign` (detached ed25519 signature
  over the canonical manifest, normalized manifest written back to disk),
  `verify` (checks a module directory exactly like the SprintEngine app).
- New `@sprintengine/module-sdk/signing` subpath export:
  `generateModuleSigningKeyPair`, `signManifest`, `verifyModuleSignature`,
  `manifestFingerprint`, `publicKeyFingerprint`. The SprintEngine app's verifier
  imports these same functions, so signer and verifier cannot drift.
- Manifest validation (`parseThirdPartyModuleManifest`,
  `validateThirdPartyModuleManifest`, `canonicalManifestPayload`) is now the
  single source of truth consumed by both the app and the CLI.

## 0.1.0 — 2026-06-10

Initial published surface.

- Manifest contracts: `CapabilityManifest`, `ModuleEntry`, `ModuleSignature`,
  `ModuleSource`, `ModuleTrustStatus`, `CapabilityCategory`,
  `BUNDLED_MODULE_IDS`.
- Permission disclosure vocabulary: `CapabilityPermission`,
  `KNOWN_CAPABILITY_PERMISSIONS` (tiered `ipc:*` scopes; `ipc:invoke` legacy
  broad scope).
- Main host: `MainHost`, `RegisterMain`, `IpcInvokeHandler`, `ServiceToken`,
  `createServiceToken`, `SidecarSpec` (including `startOn` spawn policy),
  startup/shutdown hooks.
- Notifications: `ModuleNotifyInput`, `ModuleNotification`,
  `ModuleNotificationSeverity`.
- Renderer host: `RendererHost`, `RegisterRenderer`, panel types, workspace
  type definition + layout JSON subset, Backlog item actions and link
  providers, module commands (`ModuleCommandDefinition`, scopes,
  availability), settings sections.
- `entry.preload` documented as reserved, not loaded in v1.
