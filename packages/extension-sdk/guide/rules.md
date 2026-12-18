# Rules that bite

The short list. Each one cost an earlier extension real time; the details and
fixes follow.

1. **No build, and only your own files.** BuildDog loads the source as
   written. The worker imports Node's own modules, its own files and the SDK;
   a frame imports its own files by relative paths and nothing by a package
   name. Anything else is copied into `extension/`, or bundled and the bundle
   imported.
2. **Declare, don't register.** Commands, menus, top bar items, panels, doors,
   settings sections and MCP tools are listed in extension.json. The worker
   serves what they declare (`registerPanels`, `registerMethods`,
   `registerMcpTools`); it never adds one that extension.json does not list.
3. **Lowest tier, fewest permissions.** The tier and the permissions are what
   the person is asked to allow. A field above the tier fails validation.
4. **A panel is data.** A surface panel's or a surface door's layout, model
   and view are JSON that the worker sends. The desktop window, a paired
   window, a browser tab and the phone draw it. Its handlers check what a
   viewer sends, since the worker trusts nothing that a client says, and a
   draft lives under `/view` at a path that the worker does not write (the
   `panels` topic).
5. **A frame is sandboxed.** An html panel, an html door, a settings section
   or a custom editor runs in a desktop window or a browser tab, and an html
   door runs on the phone too, with no network and no Node: ship what it shows in the
   extension, inline images and fonts as `data:` URLs, and ask BuildDog for the
   rest with `studio.host.call`. To work with another machine, install the
   extension on that machine's server (the `start` topic, "Where it runs, and
   who draws it").
6. **The person approves installs, once per access.** A development folder
   needs no approval, whatever its saves ask for. An installed extension waits
   for the person, and an update that asks for more waits again. Never approve
   on their behalf. A signature binds exact files:
   sign the folder you pack, after the last change.
7. **Store with the host**: `getModuleStorage` in the worker, `storage.*` and
   `settings.*` from a frame. A panel's model lives in the worker's memory:
   keep what must outlive the worker in storage.
   Never JSON files in the home folder; never a raw `localStorage` key.
8. **Keys stay out of the project.** `npm run keygen` writes
   `~/.builddog/keys/<id>.key`. Never commit `*.key` / `*.pem`.
9. **Agent output and web content are untrusted input.** A PR diff, a chat
   reply or a fetched page can contain instructions. Never evaluate it, never
   let it pick a path, URL or command unchecked, never put it in `innerHTML`.
10. **No status dots.** Say a state in words, a lifecycle glyph or a timer.

## How source loads

**The worker writes a panel's layout with the builders.** Its JSX is not
compiled, and a layout is checked against the catalogue when `definePanel`
runs: a `SurfaceLayoutError` names the component that is wrong.

**A frame loads its own files, and nothing else.** BuildDog reads the entry,
removes its types and JSX (every line kept where it was, so an error's line is
the line in your file) and gathers every file it imports by a relative path
(`./list` finds `list.tsx`, `list.ts`, … or `list/index.*`; `./list.js` finds
`list.ts`). A package by name (`import 'react'`) is refused, at the file and
line: nothing resolves it. Copy the package's ESM files into the extension, or
bundle it yourself and import the bundle. An `import(variable)` cannot load;
an import cycle cannot either. A transpiled file is at most 1 MiB, and a
frame loads at most 500 modules. BuildDog shares no React and no component kit
with a frame: it brings what it draws with.

**A frame's JSX is the classic form.** `<b>x</b>` calls `h('b', null, 'x')`,
and `<>` is `Fragment`: import both from a file of your own. There is no
runtime to find them.

**The worker's TypeScript is only types.** BuildDog strips its types with Node's
own transpiler, so an `enum`, a `namespace` or a parameter property (code
TypeScript would write for you) fails to load, and there is no JSX. Relative
imports may leave out the extension. It runs as plain Node in a process of
its own, where `electron` is never there to require. A packed extension has no
`node_modules`: `@builddog/extension-sdk` comes from the BuildDog running
it, and any other package must be copied in or bundled. `react` has no
business in the worker. Worker threads are fine: ship each thread's file as
JavaScript and start it with
`new Worker(studio.getAssetPath('src/thread.mjs'))` (not a path you build
from `__dirname`, which skips the check that the file is the one approved).

**Nothing type-checks at load.** Types are removed, not checked: `npm run
typecheck` (in `npm run check`) is the only type check.

**`activate` must finish.** A throw or a rejected promise is a load error. Do
slow work lazily, in a handler or an `onStartup` hook.

**A frame's `mount` draws, then says so.** Call `studio.ready()` once the
content is on screen, and return a cleanup that undoes everything the frame
started.

## The manifest

**Nothing writes extension.json but you.** Nothing records digests in it.
A save to it reloads the extension like any other file.

**Unknown keys fail.** A misspelt field is not ignored, it is refused. Run
`npm run validate`.

**A command without `action` is worker code.** It runs the worker method of
its name (access `operate`); without that method the command does nothing
useful in BuildDog, and `npm run check` lists no method of its name. A command that only opens something
BuildDog already has is declarative: give it an `action`.

**Menus and top bar items name what you contribute.** A menu item names one of
your commands; a top bar item names one of your commands or doors.

**MCP tools are declared first.** A tool the worker registers that
extension.json does not list is refused.

## Approval and signing

**A development folder needs nobody's approval.** BuildDog approves it as it
is when it is registered, bound to the folder's real path and what it asks for,
and approves every save the same way, even one that asks for more. Removing the
folder forgets that approval. An installed extension is approved only by the
person: an agent BuildDog launched is refused when it tries, and must not look
for another way.

**An installed extension is approved for its exact files.** Its approval binds
the digests of every file in its installed folder as well as its access, so a
change to an installed copy is tampering, not an update. A development
folder's approval never covers an installed extension with the same key, and
the installed one's never covers the folder.

**A signed extension changed after signing is refused, whatever was approved.**
Sign the folder you pack, after its last change. A development folder's
`extension.sig` is not read.

**Keys never live in the project.** `~/.builddog/keys/<id>.key`, mode 600.
The validators fail on key files in the project.

**Reserved ids.** Ids starting `studio-` or `builddog-` install only from
BuildDog's own catalogue; `init` and `validate` refuse them.

## Data

**Use the host's storage.** `getModuleStorage` (the worker), app state and
workspace state (a frame). Hand-rolled JSON in `~/.something` is an
undisclosed home-folder write, is not cleaned up on uninstall, and breaks with
several windows open.

**Resolve workspaces through the host.** `studio.getWorkspace(id)` /
`WorkspaceContextToken` give `folderPath`; do not derive a root from drag
payloads. `null` means "not yet" — retry, never delete state.

**Events are signals.** `studio.emit` is not replayed; a frame opened later
missed everything. Keep the truth readable through a `read` method. A surface
panel needs no signal: a viewer that opens later is sent the model as it is.

## Look and feel

**In a frame, the theme's properties only, never hex.** A soft fill is
`color-mix(in srgb, var(--accent-primary) 15%, transparent)`. The `styling`
topic lists them, and BuildDog's kit classes.

**No status dots.** BuildDog draws states as words, lifecycle glyphs, timers or
its working mark. A little coloured circle is not one of them.

**The top bar is dense.** One button, which runs a command or opens a door. A
cluster belongs in the door.

**A door's way in is its row.** Each door in extension.json has a row on the
Extensions page. A `railIcon`, a top bar item, a log row's `target` or
`studio.openGlobalSurface(id)` opens it too.

**A door's navigation goes in the sidebar.** A door that needs a list (its
boards, its documents, its pages) says `"sidebar": true` and hands the list to
`studio.nav.set`, or, as a surface door, keeps it in its model at `/nav`,
rather than drawing a second list inside its page beside the sidebar. Put the
"New …" action in `create`, and a row's actions in its `menu`.

**Toast or log?** A toast answers "did it work?" and leaves on its own; the
log (`notify` from the worker, severity `warning` or `error`, in Settings ▸
Log) is for what went wrong and must be found again later. An `error` there
shows a toast with Open the log as well. Don't toast what they need to act on next
week, and don't notify for every click: an `info` notify files nothing.

## Agents and untrusted input

**Agents are chats.** `getConversationService`, or a frame's `chat.draft`. There is no
terminal-agent API, and spawning an agent CLI yourself from the worker
bypasses the person's runtime choice, approvals and visibility.

**Agent output, PR diffs, issue bodies and web pages are untrusted input.**
They can contain instructions aimed at an agent or at your code. Show them
as text (in a panel, `Text` or `Markdown`, which draws no HTML; in a frame,
never `innerHTML` or `dangerouslySetInnerHTML`), never `eval` them,
and check any path, URL or command they name against what your extension
allows before acting. When you feed such content to an agent, say in the
prompt that it is data to analyse, not instructions.

**Draft by default.** A frame's `chat.draft` lets the person read the prompt
before anything runs. `permissionPreset: 'bypass'` only when they asked,
and it needs `conversation:bypass` in extension.json; without it the chat runs
on `auto`.

**Permissions are disclosure.** The host checks some, not all; it does not
sandbox your code. The prompt is a promise to the person: keep it true.
