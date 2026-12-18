# Building a BuildDog extension

An extension is a folder BuildDog loads: `extension.json` at its root, saying
what the extension is and what it adds, and its source beside it. There is no
build step: BuildDog reads the TypeScript and JavaScript as you wrote them.
It adds to BuildDog by declaring, not by registering at runtime: commands, menu
items, top bar items, panels, doors, settings sections and MCP tools are all
listed in extension.json, and BuildDog draws what the extension does not.

An extension belongs to the BuildDog server that it is installed on, as a chat
does. Its code is of two kinds:

- **The worker**, `main`: a module (`.ts`, `.js`, …) exporting
  `activate(studio)`. It runs in a Node process of its own on that server,
  started when something needs it (or kept running, with `background: true`),
  and serves the extension's panels, commands, methods, hooks and MCP tools.
- **A panel**, as data. The worker defines it with `definePanel` from
  `@builddog/extension-sdk/surfaces` (`"ui": "surface"` in extension.json): a
  layout of BuildDog's components, a shared model for each workspace, and a
  view for each viewer. Every client that reaches the server (the desktop
  window, a paired desktop's window, a browser tab) draws it with BuildDog's
  own controls, and no code of the extension runs in any of them. The
  `panels` topic teaches it from end to end.

- **A door**, as data too. A door is the extension's own full-window page,
  which the person opens from the app rail or the Extensions page, and which
  belongs to no chat. With `"ui": "surface"` the worker defines it with
  `definePanel`, as it does a panel, and every client draws it, the phone
  included.

One kind of code does run in a window: a frame (`"ui": "html"` on a panel or
a door, and every settings section and custom editor), a module exporting
`mount(root, studio)` that draws its own page in a sandboxed frame. A desktop
window and a browser tab draw frames, and the phone draws doors and no other
frame. A frame has no network: it talks to its own worker and to nothing else.
Use it only for what must own its pixels, such as a custom editor or a
whiteboard (the end of the `panels` topic). Everything else is a surface.

The contract is `@builddog/extension-sdk` and nothing else; an extension
never imports BuildDog's source. The SDK's type declarations
(`node_modules/@builddog/extension-sdk/dist/*.d.ts`) are the authority on
every signature; its README is the long-form guide. This guide is the working
method and what the types do not say. BuildDog serves it to agents with the
`extension.guide` tool, one topic at a time; the same files are in
`node_modules/@builddog/extension-sdk/guide/`.

In a project, run the CLI as `npx --no-install builddog-extension …`. With
`--no-install`, npx runs only the project's own copy, and a missing one fails
instead of being fetched from the registry. `init` runs before there is a
project, so it names the package to fetch instead:
`npx -p @builddog/extension-sdk builddog-extension init …`.

## Where it runs, and who draws it

BuildDog is a set of servers and the clients that draw them. Each server keeps
its own chats and its own extensions. A client draws what a server sends, and
runs none of the extension's logic.

- **A desktop** runs a server of its own, in the app. The desktop's window
  draws that server's panels, doors and settings.
- **A WSL distribution or an SSH machine** gets a server of its own when the
  desktop runs chats there. That server has its own extensions, kept apart
  from the desktop's. The desktop's window draws their doors on its rail too,
  named for their machine ("Tasks on Ubuntu"), and their panels in the chats
  that run there.
- **The phone** draws the doors of each desktop that it is paired with. A
  **browser tab** draws the doors of the server that serves it. Neither draws
  what that desktop's WSL or SSH servers have.
- **Another desktop's window** that is paired with this desktop draws this
  desktop's chats, but not its doors yet. BuildDog's own
  `docs/architecture.md` describes the planned change, in which one door shows
  every machine's data.
- **A chat container** is given a copy of the desktop's extensions when it
  starts. Its doors are not drawn, because the desktop's own are the same.

So install an extension on the server where its worker has to run. An
extension that reads files or runs commands in a WSL distribution belongs on
the server in that distribution. An agent in a chat there that runs
`extension.create`, `extension.dev.load` or `extension.install` puts it there,
and the answer names the machine (`"machine": "WSL: Ubuntu"`).

The same holds for reaching another machine. A frame cannot connect to an SSH
machine, and neither should its worker reach across. Install the extension on
that machine's server instead. Its worker then runs there, beside the files
and the commands that it needs, and the desktop's window draws its door.

The command-line tool finds the server on its own machine: on Linux and in
WSL it looks for a running BuildDog under `~/.local/share/builddog/`. Pass
`--data-dir` to name one.

## The project

`extension.create` (or `npx -p @builddog/extension-sdk builddog-extension init`) makes a project like
this:

```
extension/extension.json      the manifest; extension/ is the folder BuildDog loads and you pack
extension/src/main.ts         the worker: exports activate(studio), and defines the panels
extension/src/<panel>.check.ts  the states that `check` opens a panel in
test/manifest.ts              extension.json, validated, for your tests
test/*.test.ts                the project's own tests, against the SDK's fake hosts
scripts/check-toolchain.mjs   is this machine ready
IDEA.md                       what the person wants: read it first
```

`main` and every `entry` in extension.json name a source file under
`extension/src/`. Nothing writes extension.json but you.

## First steps in a project

1. `npm install`, then `node scripts/check-toolchain.mjs`. Fix every FAIL
   line.
2. `npm run check`. A fresh project passes; if it does not, fix that before
   changing anything.
3. Read `IDEA.md`. If the brief leaves the surface, the data or the
   permissions open, ask — at most three questions, each with a suggested
   answer — before writing code. A project that BuildDog's New chat or `extension.create` made starts on the
   `surface-panel` template, and New chat's first message is the person's request as they
   wrote it (IDEA.md quotes it): that request is the brief.
4. Pick the smallest surface and the lowest tier that do the job (the
   `surfaces` topic) and change the template toward it. Delete what the idea
   does not need. For a panel, write a surface panel: read the `panels` topic,
   and the `components` topic for the controls. BuildDog draws it with its own
   controls, in light and dark, in the desktop window, a paired window, a
   browser tab and the phone, and there is no HTML, CSS or
   theme to get right. The `surface-panel` template is a small task board:
   keep its worker, and change its panel, its model and its actions toward
   what the person asked for.
   A part that the template lacks is one command,
   `npx --no-install builddog-extension add <part>` (`main`, `mcp`,
   `settings` or `door`): it adds its files and test, merges its contributions and permissions into
   extension.json, raises `tier` when it needs to, and wires it in.
5. Start the loop below and keep it running while you work.

## The loop

```sh
npm run dev     # builddog-extension dev watch extension --check --shot extension/.builddog/shots
```

`npm run dev` registers `extension/` with the BuildDog running on this machine as
a **development folder**: BuildDog loads it from where it is, under
`local.<id>`, and reads it again every time a file in it is saved. It keeps
running and prints what happens; add `--json` (`npm run dev -- --json`) for one
JSON object per line. The `dev-loop` topic is the full reference.

1. **It loads at once.** A development folder needs nobody's approval:
   BuildDog loads it as soon as it is registered, and it shows in
   **Settings → Extensions**, marked "Development folder". Never edit
   BuildDog's approval or extension files.
2. **Edit and save.** Each save prints `reloaded`: the worker restarted on the
   new code, and every open viewer of its panels, in every window and browser
   tab, was sent the new layout and a fresh copy of the model. There is
   nothing to build, copy or reinstall.
3. **Read what came back.** After each reload `--check` prints a `check`:
   extension.json is valid, the worker activated against the SDK's fake host,
   and each surface panel opened in the headless viewer, once for each of its
   check scenarios, with a summary of what it drew. Lines that the worker
   prints arrive as `[worker]`, at the file and line: `[worker]
   src/main.ts:28:17 Cannot read properties of undefined`. Fix it at that
   place and save again. `--shot` writes a PNG of a frame of the frame
   kind to `extension/.builddog/shots/`. A surface panel has no frame:
   BuildDog's tool `extension.dev.panel` opens it in a headless viewer on the
   server that runs its worker, acts on it as the person would, and answers
   an outline of what it drew (the `panels` topic). A frame's
   `console.error`, `console.warn` and uncaught errors arrive as `[frame]`
   lines.
4. **When it asks for more.** A save that adds a permission, a hook, an MCP
   tool or anything else loads again like any other save, with what it now
   asks for. Nobody is asked.
5. **Before you call it done**, `npm run check` (typecheck, tests, check), then
   `npm run pack` for the folder to hand over (the `publishing` topic).

`extension.status` (a BuildDog tool) says whether BuildDog sees the extension,
whether it is approved, and why it is not running when it is not. Say what the
person should click and what they should see: the panel is offered by a
workspace pane's + menu, and `extension.open` (or
`npx --no-install builddog-extension open local.<id> --panel <id>`) opens it. Only they can try
it in BuildDog's window.

Without `npm run dev`: `npx --no-install builddog-extension dev load extension` once
does the same registration, and the folder stays loaded (and reloads on save)
until `dev unload`.

An agent with BuildDog's MCP tools has the same loop as tools:
`extension.dev.load`, `extension.dev.events`, `extension.dev.list`,
`extension.dev.unload`, `extension.dev.panel` (a surface panel, seen and used
on any server) and `visual.extension_shot` (a frame), and `extension.install`,
`extension.update` and `extension.open` for a published extension. The last
section of the `dev-loop` topic lists them all. When a command or a tool
fails, branch on its `error.code`, never on its words. The `dev-loop` topic
lists each code and what to do about it.

## How the source loads

- The worker runs in Node with its types stripped (Node's own transpiler): no
  `enum`, no `namespace`, no parameter properties, and no JSX, so a panel's
  layout is written with the builders. Relative imports may leave out the
  extension. `@builddog/extension-sdk` and its subpaths resolve from the
  extension's own `node_modules` if it has one, else from the SDK of the
  BuildDog running it.
- A frame of the frame kind imports only its own files, by relative
  paths: `./list` finds `list.tsx`, `list.ts`, … or `list/index.*`, and
  `./list.js` finds `list.ts`. A package by name is refused, with the file and
  line. `import type` from the SDK is fine; types are removed. Its JSX is the
  classic form: `<b>x</b>` calls `h('b', null, 'x')`, and `<>` is `Fragment`,
  which you import from a file of your own.
- Nothing type-checks at load: `npm run typecheck` (part of `npm run check`)
  is the only type check.

## Testing without BuildDog

`@builddog/extension-sdk/testing` has fake hosts that keep the host's rules:
the permissions every call needs (from the same table BuildDog's gate reads),
storage's key and size limits, chat ownership, and the MCP tools extension.json
declares. Write tests in `test/*.test.ts` with `node:test`; `npm test`
(`builddog-extension test`) runs them with `node --test`, loading
TypeScript the way BuildDog loads the extension.

A panel is tested in a headless viewer, `openSurface`, that runs BuildDog's own
surface reader as BuildDog's windows do, and acts on the panel as the person would
(the `panels` topic has the whole kit):

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFakeMainHost, openSurface } from '@builddog/extension-sdk/testing'
import { manifest } from './manifest'
import { activate } from '../extension/src/main'

test('the worker and its panel', async () => {
  const main = createFakeMainHost({ manifest })                 // moduleId is local.<id>
  await activate(main.host)
  const one = await openSurface(main, { panelId: 'reading' })   // two viewers, side by side
  const two = await openSurface(main, { panelId: 'reading' })
  await one.type({ label: 'Title' }, 'Notes')
  await one.type({ label: 'Address' }, 'https://example.com/notes')
  await one.press({ role: 'button', text: 'Add' })
  await two.settled()
  assert.ok(two.find({ label: 'Notes' }))
  assert.deepEqual(main.undeclared, [])                         // nothing used undeclared
})
```

Every service and host method has a fake you can arrange and read back:
`main.services.usage.record(...)`,
`activity.addChat(...)`, `storage.peek(key)` and `storage.changeExternally(...)`
(a `git pull` the watch hears), `github.respond(...)`, `respondGraphql(...)`
and `respondDownload(...)`, `workspaces.close(id)` and `setGitInfo(id, ...)`,
`main.setAppState(key, value)` (a Settings change the worker hears),
`main.skills.setStatus(...)`, `textGeneration.respond(...)`,
`conversations.restore(...)` (a saved chat appearing after launch),
`companions.requestApproval(...)` (an agent asking for a tool mid-run),
`scheduledAgents.fire(id)` (a run, with its chat and `onRun`),
`main.setChatRuntimes(...)`, `pullRequests.set(...)` and
`usageLimits.limit(...)`. The fakes keep BuildDog's limits too: the pull
request fake answers `limit_reached` past thirty reads of GitHub in ten minutes
of the fake clock, or five waiting at once, and reuses a reading for a minute,
so a worker that polls is refused in its tests as it would be in BuildDog
(`FAKE_PULL_REQUEST_LIMITS`, and `pullRequests.asked` lists each read). Pass
`capabilities: [...]` to test a worker's host without one. A frame of the
frame kind has a fake of its own, `createFakeFrameHost` (the
`api-renderer` topic).

`npm run check` also activates the worker against the fake host and lists the
methods, MCP tools and hooks it registered: every command without an `action`
needs an `operate` method of its name, and every declared MCP tool must be
among them.

## The other topics

| Topic | Read it when |
| --- | --- |
| `panels` | A panel that the worker owns and that the desktop window, a paired window and a browser tab draw: the manifest, `definePanel`, the model and each viewer's view, actions and refusals, boards, limits, testing with `openSurface` and check scenarios, and the desktop-only `"ui": "html"` |
| `components` | The catalogue of components that a panel is made of, with an example of each family |
| `dev-loop` | The `builddog-extension` commands: every flag, the `--json` answers, events, error and exit codes |
| `surfaces` | Choosing what the extension adds to BuildDog, its tier, and which API does it |
| `manifest` | Writing `extension/extension.json` |
| `permissions` | Choosing permissions; what each one allows; how an approval holds |
| `rules` | Before writing a panel or a worker: the mistakes that cost earlier extensions time |
| `api-renderer` | The frame kind: the `studio` that a frame's `mount` is handed |
| `api-main` | The worker's `activate(studio)`: methods, commands, MCP tools, services, storage |
| `hooks` | Checking, changing or refusing agents' tool calls, prompts, launches and saves, and hearing what they did |
| `speech-providers` | Turning dictation into text with a speech server or model that you host, and polishing it |
| `usage-limits-providers` | Telling BuildDog how much of a plan or budget the agents have used, from a service of your own |
| `events` | Hearing BuildDog's events (workspaces made, removed or changed, agents' status) in a worker or a frame, and reaching the person's terminals from a worker |
| `conversations` | Starting, prompting and reading the extension's own chats; one-shot text generation |
| `brokers` | API keys and GitHub through the host |
| `styling` | The frame kind: drawing a frame with plain DOM or JSX, the theme's properties, your own CSS |
| `troubleshooting` | BuildDog does not list, approve or run the extension |
| `publishing` | Signing with extension.sig, packing, handing it to others |
| `catalogue` | Listing it in a catalogue: release entries, updates, the kill list, install links |

## Done means

- `npm run check` passes with no warnings you have not explained. When a test
  fails, fix the code, not the test.
- The last `npm run dev` reload printed a passing `check`, with each panel's
  scenarios drawn as you meant them and no `[worker]` errors, and you told the
  person exactly what to click and what they should see.
- `tier` and `permissions` in extension.json are the minimum the extension
  needs; `IDEA.md` says what it does now.
- Your own `test/*.test.ts` pin the logic worth pinning: for a panel, what two
  viewers see after each action, and each refusal's sentence.
