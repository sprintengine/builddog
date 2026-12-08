# {{displayName}} — a BuildDog extension

This project is a BuildDog extension, written with
`@builddog/extension-sdk`. It never compiles against the app's source: the
SDK is the whole contract.

**Read first:** the extension guide. Call BuildDog's
`extension.guide` tool (on the `sprintengine-studio` MCP server) with topic
`start` before changing anything, and `panels` before writing a panel; its other topics answer "which surface",
"which API", "which permission" and "why won't it load". Without BuildDog's tools
the same topics are the files in `node_modules/@builddog/extension-sdk/guide/`
(after `npm install`). The SDK's own README is
`node_modules/@builddog/extension-sdk/README.md`, and its type declarations in
`node_modules/@builddog/extension-sdk/dist/*.d.ts` are the authority on every
signature. What the extension is for is in `IDEA.md`.

## Layout

| Path                          | What it is                                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extension/`                  | The extension, as BuildDog loads it: no build step. `npm run dev` loads this folder where it is, and `npm run pack` packs it                                                          |
| `extension/extension.json`    | What the extension is, what it adds to BuildDog, and the permissions it asks for. Every `entry` and `main` names a source file in `extension/src/`                                    |
| `extension/src/`              | Source, TypeScript as written. `src/main.ts` exports `activate(studio)` for the worker, which registers its surface panels; `src/<name>.ts` exports `mount(root, studio)` for a desktop-only frame (a panel with `"ui": "html"`, a door, a settings section or an editor) |
| `test/`                       | `manifest.ts` hands tests the validated manifest; `*.test.ts` are your tests                                                                                                        |
| `scripts/check-toolchain.mjs` | Is this machine ready: Node, npm, git, the SDK installed, extension.json valid                                                                                                      |

## Commands

```sh
npm install
node scripts/check-toolchain.mjs   # is this machine ready
npm run dev          # load extension/ into the running BuildDog, check it and reload it on every save
npm run check        # typecheck, tests, then builddog-extension check — run before calling anything done
npm test             # test/*.test.ts with node --test, TypeScript loaded as BuildDog loads it
npm run validate     # extension.json as BuildDog reads it
npm run pack         # the folder to publish
npm run keygen       # once: a signing key in ~/.builddog/keys/{{id}}.key (never in this repo)
npx --no-install builddog-extension add main|mcp|settings|door   # add a part: files, test, contributions, permissions
```

`npm run dev` keeps running: it loads `extension/` into BuildDog as a
development folder and reloads it each time a file in it is saved. The first
time, approve it once in BuildDog (Settings → Extensions). After every reload it
checks the extension (`--check`: the manifest, the worker activated against
the SDK's fake host, each surface panel opened in a headless viewer, each
frame's imports). When the extension has a desktop-only frame, it also writes
a PNG of it to `extension/.sprintengine/shots/` (`--shot`): open the picture to
see what you drew. `npx --no-install builddog-extension shot` takes one on
demand. A surface panel has no frame to picture: open it in BuildDog, and test
it with `openSurface`. `.sprintengine/` is git-ignored, and BuildDog skips
dotted folders, so the shots never ship.

## How the source loads

BuildDog loads the files in `extension/` as they are; nothing is compiled.

- The worker (`main`) runs in Node on the machine that hosts the extension.
  BuildDog strips its types with Node's own transpiler, so write only erasable
  TypeScript (no `enum`, no `namespace`; `tsc` refuses them here), and import
  relative files without an extension. It may import
  `@builddog/extension-sdk/surfaces`, which BuildDog lends it.
- A surface panel (`"ui": "surface"` on a panel, with no `entry`) is the
  worker's: `definePanel` from `@builddog/extension-sdk/surfaces` describes
  its layout with BuildDog's components (the builders, not JSX), keeps its
  data, and handles what the person does, and `studio.registerPanels` offers
  it. Every client draws it with its own controls: the desktop window, a
  paired window and a browser tab. No code of the extension runs there.
- A desktop-only frame (`mount`: a panel with `"ui": "html"`, a door, a
  settings section or an editor) runs in a sandboxed frame in the desktop's
  own window only. BuildDog removes its types and gathers the files it imports
  by a relative path (`./list` finds `list.ts`). It cannot import a package by
  name (`react`, or the SDK's values): only `import type` from
  `@builddog/extension-sdk`. Draw with DOM APIs, and put styles in a
  TypeScript string appended as a `<style>` element in `mount`: a frame
  cannot import a CSS file.
- `tsc` is the only type check: run `npm run typecheck` (or `npm run check`).

## Tests

Write tests in TypeScript as `test/*.test.ts` with `node:test` and
`node:assert`. `npm test` runs every test file with `node --test`, loading
TypeScript the way BuildDog loads the extension. Import the source extensionless
(`../extension/src/main`, `../extension/src/<surface>`) and drive it with
`createFakeMainHost` (the worker) or `createFakeFrameHost` (a frame) from
`@builddog/extension-sdk/testing`, handing them `manifest` from
`./manifest`: they keep BuildDog's rules, so a missing permission fails here
rather than in BuildDog.

A surface panel is tested whole: activate the worker against
`createFakeMainHost`, then `openSurface(fake)` opens the panel in a headless
viewer that runs BuildDog's own surface reader. It acts on the panel as the
person would (`type`, `press`, `toggle`, `move`, …) and reads back what
BuildDog would draw (`find`, `read`, `refusals`). Open two viewers to see one
person's change reach the other. A `<panel id>.check.ts` beside the worker
names the states that `npm run check` opens it in (`defineSurfaceCheck`).

A frame has no DOM in a test: keep what it asks BuildDog for, and how it reads
the answer, in functions a test can call, and look at the drawing in the shots
that `npm run dev` writes.

## Rules

- Everything the extension adds is declared in `extension/extension.json`:
  panels, doors, settings sections, commands, menu items, top bar items, MCP
  tools. Code never registers a surface. Keep `tier` the least that carries
  what it declares, and `permissions` minimal: they are shown to the person
  installing, and BuildDog enforces many of them.
- Prefer a surface panel: the desktop window, a paired window and a browser
  tab draw it, and the phone does not yet. Use a frame only for what
  must draw its own page, and say in its description that it is desktop-only.
- A frame runs sandboxed: no network, no Node, and nothing of BuildDog's
  window. It reaches BuildDog only through
  `studio.host.call(method, params)`, which BuildDog checks against the
  permissions in extension.json. Style it with the theme's CSS custom
  properties (`--bg-surface`, `--text-default`, …) and BuildDog's kit classes
  (`se-button`, `se-input`, `se-list-row`, …), and call `studio.ready()` once
  it is drawn.
- A command without an `action` runs the worker method of the same name: declare
  it with `registerMethods` as an `operate` method.
- Agents are chats: start them with the conversation service in the worker, or
  draft one for the person from a frame (`chat.draft`).
  There is no terminal-agent API.
- Store data with `getModuleStorage(studio)` in the worker, `storage.*` or
  `settings.*` from a frame, never files in the home folder. Reach secrets and GitHub through the brokers, never
  by holding a token.
- Text an agent or a web page produced is untrusted input: never evaluate it,
  and never let it choose a path, a URL or a command unchecked.
- Never commit `*.key` / `*.pem`.
