# Contributing

Thanks for wanting to work on BuildDog. This file covers how to get
the app running, which gates have to be green before a pull request is ready,
and the terms your contribution comes in under.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting set up

You need **Node 22** (22.15 or later, for its built-in `node:sqlite` and the module hooks that load an
extension's TypeScript) and npm. The repository carries a
`.nvmrc`, so `nvm use` picks the right version; CI reads the same file. Node 24
works too. Odd-numbered releases (23, 25) are short-lived and are left out of
`engines` on purpose: `npm ci` on one of them prints `EBADENGINE` warnings, and
the fix is to switch to 22 or 24 rather than to widen the range.

```
git clone https://github.com/sprintengine/builddog.git
cd builddog
npm ci
npm run dev
```

`npm ci` runs a postinstall step that restores the executable bit on the
`node-pty` spawn helper on macOS — that is expected, and terminals will not
start without it.

`npm run dev` starts the Electron main process and the renderer dev server
together; main forks the BuildDog server (`out/main/studio-server.js`, built with
main) as a process of its own, as the packaged app does. It takes port 5173 by default; if that port is busy it moves to the
next free one and gives that instance its own user-data directory, so you can
run more than one dev build side by side. Set `BUILDDOG_RENDERER_PORT` to
pin a port, or `BUILDDOG_USER_DATA_DIR` to pin a profile.

The toolchain is Node and nothing else. No gate in this repository needs a
Python on your machine, and the app neither ships nor resolves one.

To produce a build:

```
npm run build         # compile main, preload and renderer
npm run dist:mac      # or dist:win / dist:linux — packages an installer
```

The `dist:*` scripts download the bundled agent runtimes first, so the first
run of one takes a while and needs network access.

## How the code is laid out

| Path             | What is in it                                                                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main`       | The Electron main process: agent launch and state, terminal and conversation runtimes, the capability-module host, the plugin registry, CLI detection and installation, MCP configuration, the workspace registry, and the IPC handlers.   |
| `src/server`     | The BuildDog server, which owns conversations, agents and the machine's files and git. The desktop runs one, and so does every WSL distribution, SSH machine and container.                                                                |
| `src/preload`    | The preload bridge, which is the typed API that the renderer is allowed to call.                                                                                                                                                           |
| `src/renderer`   | The React user interface.                                                                                                                                                                                                                  |
| `src/shared`     | Types and contracts that are shared across processes, including the IPC contract and the plugin and skill manifest schemas. It is deliberately free of Node APIs.                                                                          |
| `packages/`      | The published packages, such as the extension SDK, the agent SDK and the conversation protocol.                                                                                                                                            |
| `resources/`     | Everything that is bundled with the app rather than compiled into it: the agent CLI plugin manifests, the marketplace registry, MCP definitions, hooks, the BuildDog plugin and its skills, the fetched agent runtimes, and the app icons. |
| `design-system/` | A self-contained design system with tokens, components, patterns and a catalog. Its own lint is enforced by the app's build gates.                                                                                                         |
| `mobile/`        | The phone app, a React Native (Expo) app for iOS and Android. It is its own package, with its own lockfile and checks (`npm run ci` inside it), and the desktop build leaves it alone.                                                     |

Extension authors should start with
[docs/extension-authors/drop-in-extensions.md](docs/extension-authors/drop-in-extensions.md)
and [docs/extension-authors/permissions.md](docs/extension-authors/permissions.md).

## Running the gates

```
npm test                                    # the unit and contract suite (Vitest)
npx vitest <file or name fragment>          # one file, re-run on save
npm run test:coverage                       # the suite with a coverage report
npm run typecheck:all                       # app and test projects
npm run lint                                # oxlint, the NUL-byte guard, then the design-system and composition lints
npm run format                              # format with Prettier (format:check only checks)
npm run knip                                # unused files and undeclared or unused dependencies
npm run verify:app                          # everything CI runs, in one command
```

Formatting is Prettier's and is checked in CI; run `npm run format` before you
commit rather than arguing with it. The linter is oxlint, configured in
`.oxlintrc.json`, where every rule that is off says why. `exhaustive-deps`
findings are warnings: fix the one you touched, but a dependency array is a
behaviour decision, so do not change one only to silence the linter.

The tree was reformatted in one commit, listed in `.git-blame-ignore-revs`.
GitHub's blame view skips it on its own; locally, run
`git config blame.ignoreRevsFile .git-blame-ignore-revs` once.

`npm run verify:app` is the one that matters: it chains the typecheck of both
the app and the test projects, the lints, the test suite, the SDK drift and
pack checks, and the feed seed checks. Run it before you open a pull request.
It is the same command CI runs.

There is one suite, with no Python half. `npm test` runs Vitest over every
`*.test.ts` and `*.test.tsx` under `src/`, `packages/` and
`resources/marketplace/` (`vitest.config.ts`). Tests sit next to the code they
test. `tests/` holds what they share: the setup every worker runs
(`tests/setup.ts`), stand-ins for modules that only exist inside Electron
(`tests/stubs/`, `tests/stand-in.ts`) and fixtures. Each test runs with the
app's own `BUILDDOG_*` variables removed from its
environment, so the suite behaves the same from a BuildDog terminal as from CI.
Each test file's `tmpdir()` is a scratch folder of its own, removed once the
file is done (`tests/temp-folders.ts`), so a test need not remove what it
makes there; it must stop the servers and processes it starts, because the
run fails, naming the file, when something is still writing there at the end
(`tests/global-setup.ts`).
The suites that assert on timing run in a `serial` project, one file at a time,
after the rest. The release-script tests under `scripts/release/` run as
`npm run test:release`, and the lint guard probes as part of `npm run lint` —
both are in `verify:app`.

The phone companion under `mobile/` is a separate package, with its own
`package.json`, lockfile and gate, and none of the commands above look at it.
It imports the protocol packages and the client runtime from `packages/` as
source, and its gate runs the runtime's and the conversation timeline's tests
too, so a change there is the phone's: run its gate as well. To
work on it, run `npm ci` and `npm run ci` (typecheck, ESLint, its token lint and
its tests) inside `mobile/`; CI runs the same as a job of its own.
`mobile/README.md` covers building it onto a phone.

Most suites predate Vitest: each file is one `test()` that walks its cases in
order and asserts with `node:assert/strict`, because the cases share state and
their order matters. Write a new file with a `test()` per case, and split an
old one the same way when you are working in it anyway.

### The cross-client gate

```
npm run build:server && npm run test:cross-client
```

Passing suites side by side do not show that the clients of one server agree.
The cross-client gate (`scripts/cross-client-gate.mjs`, the scenarios in
`tests/cross-client/`) boots the built server and drives it with several of
its clients at once, each running the code that surface really runs: the
desktop window over the BuildDog protocol, a paired desktop and the phone's own
protocol client (the modules under `mobile/src/api`) over the tailnet lane, and
a read-only embed. They share one chat on the built-in fake provider: start
it, stream a turn, send a picture, answer an approval another client's turn
raised, message a sub-agent, schedule a send, drop mid-turn and come back by
cursor, and survive the server being killed and started again. Then two
machine legs, each a chat on another machine's own BuildDog as the desktop
window reaches it: a WSL-shaped distribution, with `sh` standing in for
`wsl.exe` (a terminal agent's launch token, git, the home and file reads by
the environment methods, a server killed and started again, and the phone and
the paired desktop held off it), and, with `STUDIO_TEST_DOCKER=1` and Docker
running, an SSH machine in a container. Each of the three servers also hosts
the gate's test extension (`tests/cross-client/extension/`, driven by
`extensions.ts`): the window installs it from a folder there and switches it
off and on, and on the first server the desktop window, the paired desktop and
the phone draw its panel, press it, see its worker killed and come back, and
are refused in a sentence what they may not do. It takes under a minute on a
laptop without the SSH machine, and runs on Linux and macOS (its sockets are
Unix sockets).

Its output is a table of client by scenario, and it says what it simulates
(the Electron shell's port broker, the phone's file module, the tailnet bound
to loopback) and what it cannot run. A scenario a client cannot do yet is a
known gap in `tests/cross-client/gaps.ts`, naming the change that closes it; a
gap that starts passing fails the gate, so the change that closes one deletes
its line. A change that moves a client to another transport changes that
client's adapter in `tests/cross-client/clients/`, not the scenarios.

WSL itself cannot run on the hosted runners. Check a change to WSL chats by
hand, on a Windows PC with a WSL 2 distribution: build the app
(`npm run dist:win`), start a chat in the distribution, send a turn, answer its
approval, open a terminal agent there, then quit and reopen the app and send
again. The gate prints the same steps.

### The checks a pull request needs

CI (`.github/workflows/ci.yml`) runs on every pull request. These checks are
required to merge, as `.github/main-ruleset.json` lists them:

| Check                                                               | What it runs                                                                                                    |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Conventional PR title                                               | The title, as the merge commit's subject                                                                        |
| Build (ubuntu-latest), Build (windows-latest), Build (macos-latest) | Typecheck and build on each OS; the whole suite on macOS                                                        |
| JS tests (ubuntu-latest)                                            | `npm run verify:app` and the marketplace signatures                                                             |
| Cross-client gate                                                   | `npm run test:cross-client -- --require-ssh` against the built server, the WSL-shaped and SSH machines included |

The web client smoke, the phone app, the Android APK and the SSH machine
suites run beside them and are expected green too.

### Every screen, before and after

`npm run screens`, after `npm run build`, starts the built desktop app on a
throwaway profile and home folder of its own, makes a few chats with the
stand-in agent, and takes every screen in `scripts/screens/screens/` in light
and dark, at a small and a large window: its picture, its accessibility tree
and the errors it put in the console. It also walks first-run setup on a fresh
profile. The results go to `../.builddog-screens/<time>/` beside the checkout,
never into it. Container screens use the machine's Docker and are skipped
without it. The screens of the web client, most of them at the width of a
phone, need `npm run build:server` and `npm run build:web` too, and are skipped
without them. `--only chat-,web-` walks the screens whose names start that way.

To see what a change does to the screens, walk both builds and compare them:

```
npm run screens -- --app ../main-checkout --passes 2 --out ../before
npm run screens -- --passes 2 --out ../after
npm run screens:compare -- ../before ../after --out ../changes
```

`../changes/index.html` shows the screens that changed, and only those, before
beside after. The two passes tell what moves by itself, which is left out.

The **Nightly screens** workflow does the same every night, for main against
the night before, and by hand for any branch (Actions, Nightly screens, Run
workflow) against the commit that it left main at. It never runs on a pull
request. It fails for a screen that can no longer be reached or that puts a new
error in the console, and reports a changed one without failing.

**A new screen needs a screen here.** `npm run lint` reads the app's Settings
sections, pane kinds, pages, windows, dialogs, menus and popovers, the tabs
inside pages and the pills above the message box from the source, and fails for
one that no screen covers. A state that it cannot read, such as an empty or a
failed one, is yours to add. Add it to the file for its part of the
app in `scripts/screens/screens/`, and name what it shows in `covers`;
`scripts/screens/screens.mjs` says how. A part that a throwaway profile cannot
reach goes in `scripts/screens/not-pictured.mjs` with the reason.

**The phone app has a walk of its own**, `npm run screens` in `mobile/` (after
`npm ci` there), with the same options and results, so `screens:compare` reads
it too. It draws the app's own components in Chromium through
`react-native-web`, over the fixture desktop, at the sizes of an Android phone
and an iPhone. It needs no simulator, and it cannot show what the system draws:
the keyboard, alerts, native scrolling and the moves between screens. The
nightly workflow has a job for it, whose artifact is `phone-screens-changes`. A
new route needs a screen in `mobile/scripts/screens/screens/`, or a reason in
`NOT_PICTURED` beside them, and `npm run lint` at the root checks that as well.

**The shared components are pictured too.** `npm run screens:components` draws
the real components of `src/renderer/src/components/ui/` in their variants,
sizes and states, in light and dark, in a headless Chromium, with no build of
the app (the first time, `npx playwright-core install chromium`). It takes the
same `--app`, `--passes` and `--out`, and `npm run screens:compare` compares two
of its runs in the same way. The nightly workflow does it beside the screens.
`npm run lint` fails for a component there that no picture shows: add it to the
file for its family in `scripts/screens/components/specimens/`, or, when it
draws nothing of its own, to `scripts/screens/components/not-pictured.mjs` with
the reason. The words in a specimen are fixtures and stay out of `copy`.

## The design-system rule

UI contributions must consume the design system in `design-system/` rather
than restyling around it. `design-system/USAGE.md` is the contract; read it
before you touch anything visual. In short:

- Style only with the `--sem-*` semantic tokens from
  `design-system/foundations/tokens.css`. The `--ref-*` variables are internal
  plumbing and are not for component code.
- Never hard-code a colour, space, control height, radius, duration or
  z-index. If the scale is missing a step, add it to the token source instead
  of writing a local pixel value.
- Reuse a component from `design-system/components/` before building a new
  one, and read its `component.md` for anatomy, states and accessibility
  behaviour. `design-system/catalog/index.html` shows what exists.
- Dark mode comes from the semantic variables. Do not write per-mode
  overrides.
- Two font families exist permanently, `--sem-font-family-ui` and
  `--sem-font-family-mono`. Adding a third is a system change, not a styling
  choice. Typeset content (math in replies) brings its own
  faces inside that content only; `design-system/foundations/principles.md`
  lists them.

This is enforced, not advisory. `npm run lint` runs
`scripts/lint-design-tokens.mjs`, `scripts/lint-panel-composition.mjs`,
`scripts/lint-primitive-duplication.mjs`,
`scripts/lint-door-surfaces.mjs` and
`scripts/lint-design-system-conformance.mjs`. If you change the design system
itself, `node design-system/scripts/lint.mjs` must also exit 0, and the
generated files (`foundations/tokens.css`, `catalog/index.html`) are rebuilt
by their build scripts rather than edited by hand.

## Changing a wire format

Two of the app's protocols are spoken between BuildDogs: another BuildDog on a
tailnet, and the phone app under `mobile/`. Every end is the same build and is
updated together, so a change to either wire bumps its version and changes both
ends in one pull request. There is no fallback for an older peer: a version
mismatch is refused, in words that name both versions. Check which of the
enforcement sites have to agree.

[`docs/compatibility.md`](docs/compatibility.md) is the policy, and it is short.
Read it before you change anything that crosses either wire.

## Adding a channel between a window and main

IPC is for the desktop shell alone: windows, dialogs, updates, revealing a
file. Everything else a window does goes over the BuildDog protocol, the same
methods a paired desktop, the phone and a browser tab use, so a feature built
for the local window works on every client. Every channel has a row in
`src/shared/ipc-inventory.ts`, saying whether it is the shell's (and why) or
which part of the protocol replaces it. Main refuses to register a channel
without a row, and `src/main/ipc-inventory.test.ts` holds the rows to what
main, the server, the modules and the preload really register and use. It
also counts the rows still waiting to move, so a new non-shell channel fails
it: add a protocol method instead.

## Names that do not go in the tree

This repository was private for most of its life, and three habits from then
have to stay dead. All are about names, and all are cheap to get right while you
are writing the line.

**No competitor product names.** Not in comments, not in test names, not in
assertion messages, not in a `component.md`. A comment exists to explain why the
code is shaped the way it is, and that reason always survives without the name:
"⌘⇧M toggles the model picker (X's `modelPicker.toggle`, adopted)" is a sentence
about why the chord sits on that key, and should be written as one. Citing
another product's internal identifiers is worse than naming it, because it reads
as having had its source open alongside ours.

The rewrite is never a deletion. Dropping the sentence and leaving an
unexplained constant behind loses the only thing that was worth keeping. If a
ruling has a date, keep the date — `(owner ruling 2026-09-10)` is useful; the
clause naming whose launcher prompted it is not.

The agent CLIs the app drives — Claude Code, Codex, Cursor, OpenCode, Gemini,
Grok — are runtimes it integrates with, not competitors. Name them freely; they
are part of what the app is.

**No tracker ticket numbers.** A tracker ticket number such as `(MC-2183)` in
a comment is a link that a reader of the repository cannot follow. Say what the
ticket changed — "since workspace creation moved to main", not "since MC-2158"
— or leave it out when the sentence stands without it. A ticket key used as
data (a fixture's `MC-240`, an example of the id format) is fine.

**No real identities in fixtures.** A test fixture needs a plausible value, not
a true one, and the tree already has the placeholders:

| Instead of                           | Use                                                         |
| ------------------------------------ | ----------------------------------------------------------- |
| A real home directory                | `/Users/dev/…`, `/Users/me/…`                               |
| A real tailnet id                    | `tail1234.ts.net`, `example.ts.net`                         |
| A real machine name                  | `mac-mini`, `dev-macbook-air`, `android-phone`, `build-box` |
| A real email or account handle       | `dev@example.com`, `acme`                                   |
| A real repository or private package | `github.com/acme/app`                                       |

The same goes for absolute paths in doc comments that use a machine as a worked
example: the example is the point, the machine is not.

**Generated files are not edited.** `design-system/catalog/index.html` and
`design-system/foundations/tokens.css` are built from their sources. Fix the
`component.md` or the token source and rebuild
(`node design-system/scripts/build-catalog.mjs`) — a hand-edit is reverted by
the next build and passes review looking correct.

None of this is enforced by a lint. It is checked when the change is reviewed,
so the cost of getting it wrong is a round trip.

## Commit messages

Commit subjects and pull request titles must use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
feat: add workspace search
fix(updates): retry interrupted downloads
feat!: remove the legacy workspace format
```

The format is `type(scope)!: description`; scope and `!` are optional. Use a
plain description of what changed, without private ticket numbers or a trailing
full stop. Accepted types are `feat`, `fix`, `perf`, `refactor`, `docs`,
`style`, `test`, `build`, `ci`, `chore` and `revert`.

A merge to `main` publishes nothing by itself. Main feeds a nightly train, cut
every six hours at most and only when main has moved, and a stable release is a
maintainer promoting the commit the latest nightly shipped. The commit type
still decides the version, and the next nightly carries it at once:

| Commit                                                       | Version bump                                   |
| ------------------------------------------------------------ | ---------------------------------------------- |
| Any type with `!` or a `BREAKING CHANGE: description` footer | Major from 1.x; minor while the version is 0.x |
| `feat` without a breaking change                             | Minor                                          |
| Every other accepted type                                    | Patch                                          |

While the app is at 0.x nothing is promised, so no commit can derive 1.0.0:
that version is published only when a maintainer types it into the stable
promotion's `version` input.

Merge pull requests with a merge commit, never a squash or a rebase. Every
commit on the branch reaches main as it was written, so the history keeps the
steps a change was built in; a squash would fold them into one. GitHub uses the
PR title as the merge commit's subject and its body as the commit body, so the
required **Conventional PR title** check validates the message used for
versioning, and the release reads main's first-parent history, which is those
merge commits alone; a rebase would put a branch commit at the tip instead. Mark breaking changes in that title
or body even if a branch commit already describes them. Write the body as prose
explaining why the change was made and what a reviewer needs to know.

Do not manually bump the app version. The workflow derives it from the
preceding stable tag and the strongest change since that tag, stamps the build
before compilation, and publishes installers and updater manifests together.
Package versions for the independently published SDKs are managed separately.
See [the release checklist](docs/release-checklist.md) for how a nightly is cut,
how stable is promoted, the hotfix tag route, how an installed app chooses its
update channel, and repository enforcement settings.

## Pull requests

- Branch off `main`.
- Keep the change to one thing. A refactor and a behaviour change in the same
  pull request are hard to review and harder to revert.
- `npm run verify:app` must be green. A pull request with a failing gate will
  not be merged, and CI runs the same commands.
- Describe what changed and why in the same voice as the commit messages.
- If the change is user-visible, say how you checked it in the running app.

## Licence and contribution terms

The repository is licensed under the MIT License. See [LICENSE](LICENSE).
`packages/extension-sdk` and `packages/conversation-protocol` each carry their
own MIT licence file as well.

The desktop app ships the licence notices of the packages that it includes in
`resources/third-party-notices.txt`. The file is generated, so do not edit it
by hand. After a change to the dependencies, or to what the main, preload or
renderer code imports from them, run `npm run notices` and commit the file
that it writes. `npm run verify:app` fails while the file is out of date, and
it also fails when a package that ships has a licence outside the allowed list
in `scripts/third-party-notices.mjs`. A font's licence is often not its
package's, so every font that the app ships needs an entry, with its licence
and copyright notice, in that script's `FONTS` list, and the check fails for a
font that has none. The full licence texts that the fonts name are in
`scripts/notice-texts/`.

When you contribute, you licence your contribution under MIT. You keep the
copyright in what you wrote.

**There is no CLA.** You are not asked to sign anything, and opening a pull
request is not an assignment of copyright. If that ever changes it will be
stated here first.

Only contribute code you have the right to contribute. If your employer owns
your work, get their sign-off before you open the pull request.
