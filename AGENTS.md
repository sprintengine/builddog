# Agent instructions — BuildDog

`CONTRIBUTING.md` is the contract: how to run the app, which gates have to be
green, and how commit messages are written. Read it before you open a pull
request. Three of its rules are repeated here because they are broken while a
comment is being typed, not at review time.

BuildDog is one app that runs across all of a person's machines. A window, a
browser tab or the phone connects to each machine's server and shows
everything as if it were one computer: every chat and every extension, from
every machine. Servers do not know about each other. The client does the
joining. `docs/architecture.md` explains how servers, clients and extensions
fit together, with a diagram. Read it before you change anything that crosses
a machine, and before you tell the owner how a feature works across machines:
check the claim against that document and the design documents that it links
to, not against memory.

Then go to `docs/feature-map.md`: where each feature lives (its server side, its
components, its wire and its tests). When you add a feature or move one, update
its entry in the same change; `npm run lint` checks every path it names.

## Every feature works on every machine

A chat looks and behaves the same whichever machine it runs on (owner ruling
2026-11-07). Anything added to a conversation, its display or the panes around
it has to work in full in a chat on a paired machine, in the same change. The
feature set of remote control is the feature set of the app. Work that runs
only locally is not finished, however good it looks on the machine it was
built on.

- A branch that turns something off away from home is the bug, not the fix.
  A chat's transport has no kind: it names its environment
  (`transport.environment`), what it may do is negotiated from its server
  (`transport.capabilities`), and what the window's shell reaches of its disk
  is `useShellReach`. A "local or remote" check deciding whether a feature
  exists is how this went wrong (quoting a passage once shipped that way: a
  local chat got a chip and a paired one a plain blockquote), and
  `scripts/lint-chat-locality.mjs`, run by `npm run lint`, keeps it out of
  the chat view.
- No chat record names another machine. Every record a desktop keeps is its
  own chat; another machine's chat is read from that machine's list and held
  in a window by its address, with no record here. A record's `hostId` says
  only where this computer runs the chat's terminals (`wsl.exe` for a WSL
  terminal chat), never where the chat lives. The same lint keeps records of
  other machines' chats (`remoteOrigin`, a record's `environment`) out of all
  of the renderer's chat code (`components/panels/`, `web/embed/`,
  `components/workspace/`, `palette/`, `settings/`, `hooks/`, `store/`,
  `utils/` and `studio/`); route-kind tests and pairing look-ups out of all of
  it but `studio/`; and record `hostId` reads out of the panels, the embed,
  `workspace/`, `palette/`, `settings/` and `hooks/`. The exceptions are the
  lines marked `chat-locality-allow:` with their reason (a `hostId` read for
  where the chat's terminals run says so there).
  The one record on a desktop that names another server's chat is its list of
  the chats in the chat containers that it made
  (`src/server/desktop/container-chat-rows.ts`), which its paired devices read
  because only that desktop reaches those containers. It is kept by the
  desktop's server, never by a window, and goes with its container.
- When a feature needs something the wire does not carry, carry it. Add it
  behind a capability (`docs/compatibility.md`) only when machines of the same
  build differ in whether they can do it. Every peer is the same build, so there
  is no fallback for an older one. Reading only local records, as a list of sub-agents did, is the same mistake
  without a branch to find.
- The phone counts. Build it there too, unless a phone cannot do it, and then
  say so in the pull request.
- The exceptions are few: something that is about this machine's own desktop,
  such as revealing a file in Finder. Offer the nearest thing that does make
  sense for the far machine.
- A pull request that touches a conversation says how it was checked in a
  paired chat. If it was only simulated, it says that.

## New features are extensions

A new feature is built as an extension (owner ruling 2026-12-22). The app is a
platform that other people build on, and a feature of our own that goes through
the extension SDK shows what the SDK is missing.

- When the SDK cannot do what the feature needs, add it to the SDK, in full. A
  component goes into the design system and the component catalogue, and a
  function goes into the SDK. Do not work around the gap in the extension, and
  do not build the feature into the app because the SDK is short of something.
- What is added works in the window, in a browser tab and on the phone, for
  every machine, as the section above says. Its guide in
  `packages/extension-sdk/guide/` and its entry in the SDK's changelog come in
  the same change.
- Our own extensions live in the `builddog-extensions` repository, one folder
  each.
- A fix or a change to something that the app already does stays where that
  thing is.

## No competitor product names

Not in comments, not in test names, not in assertion messages, not in a
`component.md`. This repository was private for most of its life and its
comments carry honest notes about where an idea came from; in a public repo the
same sentences read as running commentary on another product, and the ones
citing another product's internal identifiers read worse than that.

**Rewrite, never delete.** A comment exists to explain why the code is shaped
the way it is, and that reason always survives without the name. Turn "⌘⇧M
toggles the model picker (X's `modelPicker.toggle`, adopted)" into a sentence
about why the chord sits on that key. Keep a ruling's date —
`(owner ruling 2026-09-10)` is useful; the clause naming whose launcher prompted
it is not. Deleting the sentence and leaving an unexplained constant behind
loses the only part that was worth keeping.

The agent CLIs the app drives — Claude Code, Codex, Cursor, OpenCode, Gemini,
Grok — are runtimes it integrates with, not competitors. Name them freely.

## No tracker ticket numbers in the tree

A tracker ticket number such as `(MC-2183)` in a comment is a link that a reader
of the repository cannot follow. Say what the ticket changed instead — "since
workspace creation moved to main", not "since MC-2158" — or leave it out when
the sentence stands without it. A ticket key as data (a fixture's `MC-240`, an
example of the id format) is fine.

## No real identities in fixtures

A fixture needs a plausible value, not a true one. Use the placeholders the tree
already uses: `/Users/dev/…` and `/Users/me/…` for home paths,
`tail1234.ts.net` and `example.ts.net` for tailnets, `mac-mini` /
`dev-macbook-air` / `android-phone` / `build-box` for machines,
`dev@example.com` for an address, `acme` for an org. Never a real machine name,
tailnet id, email, account handle, or absolute path out of someone's home
directory — including in a doc comment that uses one as a worked example, where
the example is the point and the machine is not.

Nothing here is enforced by a lint. It is checked when the change is reviewed.

## Generated files

`design-system/catalog/index.html` and `design-system/foundations/tokens.css`
are built, not edited. Change the `component.md` or the token source and rebuild
with `node design-system/scripts/build-catalog.mjs`. A hand-edit survives review
looking correct and is silently reverted by the next build.

The catalog's Catalogue tab comes from `design-system/surfaces/catalogue.json`,
which the window's own controls draw from the components catalogue and its
examples. A change to the catalogue, its examples or the way the window draws
one of its components shows in that file: rewrite it, and the catalog with it,
with `UPDATE_EXTENSION_REFERENCE=1 npx vitest run
src/renderer/src/components/extensions/components/catalogueExamples.test.tsx`. The
stylesheet in the file is left out of the check, so a change to the app's
styles elsewhere does not fail it, and it is compiled afresh each time that
the file is rewritten.

## Warnings: a toast, a chat's own warning row, or the log

No notice strip runs across the workspace or over where people work with
their agents: no banner pushing a pane's content up, no bar at the foot of the
workspace card (owner ruling 2026-12-03).

- A warning or error a person needs is a toast (`showToast`,
  `store/toastStore.ts`), kept for important things.
- A condition about one chat may show in that chat's own warning area above
  its composer (`ComposerTrayRow` with `tone="warn"` or `"error"`), which shows
  one at a time.
- Everything else goes to the diagnostics log only
  (`utils/diagnostics.ts` in the renderer, the main process's diagnostics log).
  A normal state, or a thing nobody can act on, is not a warning.

## Words live in one file

Every word a person reads goes in `src/shared/copy/en.ts`: labels, tooltips,
notices, toasts, errors a window or the phone shows, and refusals the server
sends to a window. Code reads them from `copy`; it does not write them inline.
`npm run lint` runs `scripts/report-copy.mjs --check`, which holds each file to
its count in `scripts/report-copy-baseline.json`, exactly:

- more inline words than the count fails, and so does a new file with any;
- fewer fails too, until you run `npm run report:copy -- --write-baseline`, so
  every move shows in review;
- the baseline never rises against the base branch's (the PR's base, else
  `origin/main`). A renamed file carries its
  count: rename it, run `--write-baseline`, and the old key's count moves to
  the new one, as long as the total does not rise.

Agent tool definitions (a tool's `description` in a `*-tools.ts` or
`mcp-dispatch` file, and any `inputSchema`) are exempt: an agent reads them,
not a person. So are log lines, tests and the published packages. The gate
also counts a sentence that a function returns, a constant holds, a list or a
map carries, or a call takes, and a sentence joined with `+`. In those places
it counts only text that reads as words, so code and commands pass. Prompts
that an agent reads as its input are not copy either; mark them.

Text that sits where words usually do but that no person reads, such as an
error that only a broken caller can raise or a value that a protocol compares,
is marked with a `// not-copy: <reason>` comment on the line above it. The
marker covers the statement, property, argument or element that starts right
after it, and nothing else; a marker without a reason covers nothing. The gate
refuses a plain marker that would cover a function, a class or more than 12
lines, because a sentence added inside it later would hide there. A block that
is not copy as a whole, such as a table of names, a script or a prompt built
in one place, takes the explicit form `// not-copy-block: <reason>`. The report
lists what the markers cover, with their reasons, and lists the blocks
separately with their line counts, so that review can read them. If a person can see the text in a window, on the phone, in a
notification, a menu or a chat, it is copy, and a marker is the wrong tool.

## How the words are written

Write for a smart friend who is new to the app (owner ruling 2026-12-22).

- Say what happens to the person and what they can do next. Don't explain how
  the app works inside.
- Use short sentences and everyday words. Write "Couldn't save your theme", not
  "The theme preference was not persisted".
- Keep our internal words out: pool, lease, held, persisted, cache, payload,
  runtime, transport, surface, harness, registry, "is invalid", "is
  unavailable".
- Words that people already use are fine: branch, commit, worktree, terminal,
  plugin.
- Never drop a fact that matters: what gets deleted, what is kept, what can't
  be undone, or what something can access. Check the code, because simple but
  wrong is worse than clumsy.
- If it's already clear, leave it alone.

## No status dots

The app draws no status dots (owner ruling 2026-09-28). A small disc has no
shape, so "working", "waiting" and "failed" read alike. Say a state with a
word, a lifecycle glyph, a timer, or the working mark (`ui/WorkingMark.tsx`).
An agent a conversation spawned wears the logo of the harness it runs on
(`agentChat/subagentIcon.tsx`, owner ruling 2026-11-05), beside words that say
how it is doing.
The one exception is an MCP server's connection state in the composer's Skills
& MCPs picker (owner ruling 2026-10-09): a dot beside the server's name, with the
state's word as its accessible name and tooltip
(`agentComposer/SkillsAndMcpsPicker.tsx`). It does not license a dot anywhere
else.
`StatusDot` keeps its name because modules import it, but it draws shapes; a
`rounded-full` bullet added somewhere else is the same dot by another name.
