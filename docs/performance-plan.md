# Performance plan

Proposal, 2026-12-09. Status: the owner has ruled on how the checks run and
on Monaco (see the end). Nothing in this plan is built yet.

This plan comes from one sweep of the whole app: the window, the server, the
wire to paired machines and the phone, and the phone itself. Each item names
the code that it concerns, its rough size (S, M or L) and how its gain would be
measured. No gain in this document has been measured in BuildDog yet. That is
why the measuring work comes first.

## The order of the work

1. Build the first four measuring steps below. Without them, nobody can tell
   a real gain from noise.
2. Do the small fixes, each one with a number from before and a number from
   after. For extensions, the cached discovery comes first.
3. Do the medium-sized work in the order that the measurements suggest.

## Measuring

What can be measured today:

- The phases of a launch (`scripts/measure-startup.mjs`, with the marks in
  `src/shared/startup-timeline.ts`).
- The time until New chat takes typing
  (`scripts/measure-time-to-typeable.mjs`).
- Render counts, which gate CI (`tests/render-counter.ts` and the tests named
  `*renderBudget.test.tsx` and `chatRenderBudget.test.tsx`).

What cannot be measured today: whether a branch is faster or slower than
`main`, the time to switch chats, the delay for each key typed, scrolling, the
memory of the window, the server's cost at idle, and the bytes on the wire.

The steps, smallest first:

1. **A check on the JavaScript that a launch loads (S).** The `eagerChunk()`
   function in `scripts/measure-startup.mjs` already adds it up. The check
   reports when the total grows past a set figure.
2. **A comparison of two checkouts (S to M).** Add an `ab` mode to the two
   measuring scripts. It runs checkout A and checkout B in turn (A, B, then B,
   A), so that drift on the machine lands on both sides. It reports a change
   only when the change is larger than the spread between two runs of the same
   checkout. It warns when the machine was busy.
3. **A test of the bytes on the wire (S to M).** It measures the snapshot for
   opening a long chat, one streamed turn, `conversation.list` with fifty
   chats, the number of list calls in a minute, and the number of frames that
   change nothing. These counts are the same on every run, so each is held to
   a ceiling. Each ceiling is lowered after a gain, so that the gain cannot
   slip back.
4. **A nightly suite that reports regressions (M).** A workflow runs every
   night on `main`, and pull requests do not run it. It builds last night's
   commit and tonight's commit on one runner and compares them in alternating
   runs, so that a slow runner does not read as a regression. It runs the
   checks above, the launch and time-to-typeable timings, the idle memory of
   the main and server processes, and the memory that each extra idle chat
   adds. It writes the figures to the run's summary. On a regression it opens
   one issue, or adds a comment to the open one, which names the figure and
   the range of commits. It blocks nothing. A run that did not do its work is
   reported as a failure, never as a pass.
5. **A mock agent that replays a recorded turn at its real pace (M).**
   `src/main/providers/mock-conversation-provider.ts` answers at once today,
   with a single piece of text. Streaming and switching cannot be measured
   honestly until it can play a recorded file of events with their delays.
6. **A benchmark of the real window, run by hand (M to L).** It uses the
   Playwright launch from `scripts/measure-time-to-typeable.mjs`, a profile of
   sixty seeded chats (`tests/chat-log-seed.ts`), and the render counter. It
   measures the time from a click on a chat to its rows being on screen, the
   delay for each key in the composer, frames while scrolling, and the heap
   after a collection.
7. **A count of synchronous calls and timers that can only fall (S).** A lint
   holds the number of synchronous file, spawn and database calls and of
   `setInterval` calls in each file of `src/main` and `src/server` to a
   recorded figure, in the way that `scripts/report-copy.mjs` holds inline
   words. It takes seconds, so it runs with `npm run lint`.
8. **A record of what was running in a stall (M).** The server samples the
   delay of its event loop (`src/server/bootstrap/serve.ts`) with no stack,
   and the main process has no probe. A worker thread watches both loops and
   writes the stack to the diagnostics log when one stops answering.

Left out on purpose: a benchmark on a phone simulator, a fake pull request
host, noise figures for each operating system, a long soak run with thousands
of seeded workspaces, and small benchmarks of single functions. Small
benchmarks go stale when nobody runs them. A timing from one run means little,
because the machines that run CI are noisy. That is why the nightly suite
compares two commits on one runner.

## Launch and memory

- **Minify the main bundle and the server bundle, and write them as ASCII
  (S).** `electron.vite.config.ts` sets no `minify` for either. The server
  loads about 9 MB of source at start and the main process about 6 MB. V8
  keeps that source in memory, and it keeps a file at two bytes for each
  character when the file holds any character outside ASCII. Keep function
  names, and ship source maps so that a stack trace in the diagnostics log
  stays readable. Measure the memory of both processes after ninety idle
  seconds.
- **Give the server process a compile cache (S).** The main process has one
  (`src/main/compile-cache.ts`). The server process, which loads more code,
  has none (`src/server/desktop-main.ts`,
  `src/main/server-supervisor/utility-launcher.ts`). Measure the time from the
  fork to the server's ready mark.
- **Load the surface-checking libraries on first use (S).** The server loads
  them at start (`src/server/extensions/surfaces/surface-check-tools.ts`,
  `src/server/agent-surfaces/agent-surface-check.ts`).
- **Take Monaco off the path to the first paint (M).** The window loads about
  8 MB of JavaScript before its first render, and Monaco is the largest part
  (`src/renderer/src/utils/monacoRuntime.ts`, `src/renderer/src/main.tsx`). A
  browser tab downloads all of it too. Keep Monaco bundled, start loading it
  after the first paint, and wait for it only where an editor mounts. The cost
  is a second path through the code, and an editor opened in the first moment
  after launch may wait briefly.
- **Each process loads only its own code (M).** The bundler puts every module
  that both entries import into shared chunks, so the main process and the
  server each load the other's code at start.

## Typing and scrolling

- **Plain keys skip the shortcut resolver (S).** Every key press walks every
  command, parses every binding again and sorts the result
  (`activeBindings` in `src/renderer/src/commands/commandDispatcher.ts`,
  called from the listener in
  `src/renderer/src/components/workspace/WorkspaceManager.tsx`). Parse the
  bindings once, index them by key, and test the key before anything else.
- **The highlight styles apply only while they are in use (S).** Five
  `::highlight` rules in `src/renderer/src/assets/index.css` (find and quotes)
  match every element, so a scroll through a long chat restyles all of them.
  Put each rule under an attribute that is set only while find is open or a
  quote is registered.
- **A move of the caret no longer redraws the chat (S).** `composerCaret` is
  state in `src/renderer/src/components/panels/AgentChatView.tsx`, so an arrow
  key in the composer redraws the whole view. Only the composer's menus read
  it.
- **Look at the redraw on each streamed flush (M, after measuring).** The
  transcript is virtualised and streamed text is split into blocks already.
  What remains is that the chat view's body runs again on each flush every
  50 ms.

## Network

These matter most on a paired machine and on the phone, where the wire is a
real network.

- **Compress the sockets (M).** No socket is compressed today. The codec in
  `src/main/automation/tailnet/websocket-frames.ts` never negotiates
  `permessage-deflate`. Add it for the tailnet listener, the dialer between
  machines and the web listener. Leave the loopback connection alone, where
  compression only costs processor time. Check first that the phone's
  WebSocket supports it.
- **The phone follows the push for the chat list (S).** The phone asks for the
  whole `conversation.list` every 15 seconds while any agent works
  (`mobile/src/features/conversations/ConversationsScreen.tsx`). The
  `conversations.changed` push that the desktop's sidebar follows already
  exists. Each list read also runs a Git summary for every live chat, so the
  poll costs the desktop work as well as bytes. Add a revision to the list, so
  that a reader that is up to date gets a short "not modified" answer.
- **A paired desktop stops reading every session on every step (S).**
  `src/renderer/src/studio/environmentChats.ts` reads the whole `session.list`
  again 300 ms after each lifecycle event, and those events include every tool
  step and every usage report of any chat on the other machine. Leave the step
  and usage events out, and do not read while the window is hidden.
- **A chat opens with less (M).** A snapshot carries up to 2 MiB, with a
  preview of up to 4,000 characters for every tool result
  (`src/server/conversation-stream-shaping.ts`). The view folds most of those
  steps behind one line, and the whole body is already fetched when a row is
  opened. Send a preview of a few hundred characters for a step in a finished
  turn, and lower the size of a page.
- **Streamed text goes out once per flush (S).** Each small piece of text is
  its own frame with six ids and a timestamp. The log already merges pieces
  over 40 ms (`src/main/conversation-event-log.ts`). Publish the merged piece
  to clients too.
- **Send each model catalog once (M).** Every row of the chat list repeats its
  agent's model catalog (`src/server/core/conversation-host.ts`). Send one
  table of catalogs beside the rows. This needs a capability for older phones
  (`docs/compatibility.md`).

## Work at idle

Each of these is size S.

- The usage scan runs every 2 minutes for ever once any extension asks for it
  (`src/main/usage/usage-service.ts`). Stop it when nobody is listening.
- A file check runs every second on the main process
  (`src/main/module-host/module-app-state-mirror.ts`), and a storage poll runs
  every 2 seconds (`src/main/module-host/module-storage.ts`).
- The extension worker log writes each line with `appendFileSync` on the
  server's event loop (`src/server/extensions/workers/worker-log.ts`). Make
  the write asynchronous and in order.
- The roots of the backlog are resolved again every 60 seconds, including
  roots with no backlog folder (`src/server/backlog/backlog-domain.ts`).

## Extensions

Nobody had looked at the cost of the extension platform before this sweep.

- **Extension reads use the cached discovery (M).** Every panel open, settings
  read, setting write and refresh of the extension list reads and hashes every
  file of every installed extension again, synchronously on the server's event
  loop (`installed` in `src/main/modules/module-lifecycle.ts`, which calls
  `discoverUserModules`). It grows with the total size of everything
  installed, and chat streaming and terminals stall while it runs. The server
  already keeps a cache that is invalidated correctly
  (`src/server/extensions/extension-discovery.ts`), and the lifecycle does not
  use it. The cache must still notice a file that changed on disk.
- **A frame's document and code are built once (S).** Each frame open
  transpiles every module file again
  (`packages/extension-sdk/src/source-modules.ts`,
  `src/main/modules/extension-surface-entries.ts`) and hashes the built
  document three times. Cache the transpiled code by the file's verified hash,
  and the built document by its content digest, point, id and theme.
- **A frame's call to the host reads nothing from disk (S).** Each call reads
  the kill list and the overrides from disk, and every 2 seconds hashes the
  extension's whole folder (`src/main/modules/extension-frame-grant.ts`). Keep
  these in memory.
- **Workers hold less memory (S).** Every extension that lists a hook keeps a
  whole worker process running, with no cap on its heap
  (`src/server/extensions/workers/worker-process.ts`). Add a heap flag to the
  fork. Let a panel in a hidden workspace release its worker
  (`src/server/extensions/workers/worker-manager.ts`).
- **Worker crashes are counted inside a window of time (S).** The restart
  count is never reset after a restart that worked, so four crashes spread
  over several days switch an extension off (`worker-manager.ts`).
- **Tool hooks cost less on each tool call (M, after measuring).** Hooks run
  one extension after another, the payload is cloned for each, and the hook
  after a tool carries the tool's whole output
  (`src/server/extensions/agent-contributions/`). Run observers side by side
  and send a preview of the output.
- **A surface panel redraws only what changed (M, after measuring).** The
  reader rebuilds the whole view for each update
  (`packages/surface-reader/src/reader.ts`).

## Terminals and long sessions

- **Hidden terminals give back their graphics memory (M).** A hidden terminal
  keeps its WebGL drawing buffers at full size
  (`src/renderer/src/utils/terminalWebglBudget.ts`). Release them after a
  delay and restore them before the next paint. A terminal without a context
  falls back to a renderer that adds about 800 style rules to the document, so
  detach that renderer while the pane is hidden.
- **Typing stays quick while an agent floods output (S).** Output waits 16 ms
  unless there was recent input and the chunk is small
  (`src/main/terminal-output-buffer.ts`). Shorten the wait for the pane in
  front.
- **Git status stops at a row limit (M).** Status reads every untracked file
  into a buffer of up to 20 MB and sends every entry to the window
  (`src/main/git-status.ts`, `src/main/git-run.ts`). Stream it, stop at a
  limit, keep staged and conflicted files whatever the limit, and say that the
  list was cut short.
- **Hidden browser tabs are freed when memory is low (M).** Tabs are closed
  only after 24 hours unused
  (`src/main/browser/browser-tab-auto-close.ts`).
- **Measure three costs before fixing them (S).** These are the scrollback of
  25,000 lines for each terminal (`src/shared/terminal-history.ts`), editors
  kept mounted in hidden workspaces, and graphics memory that may grow with a
  terminal's glyph atlas over a long session.

## The phone

- **Go to the network only after a real spell in the background (S).** Four
  handlers fetch whenever the app becomes active, even after a glance at the
  system's control panel: `mobile/App.tsx`,
  `mobile/src/features/conversations/ConversationsScreen.tsx`,
  `mobile/src/navigation/SessionDataProvider.tsx` and
  `mobile/src/features/updates/useAppUpdate.tsx`.
  `mobile/src/features/conversations/usePhoneConversation.ts` already waits
  for a real background, and the others should follow it.

## Already in place

These were checked and need no work: a virtualised transcript, streamed
markdown split into blocks, chats kept mounted for a fast switch, a chat
fetched on hover, memoised sidebar rows, history read in pages from an index,
streamed deltas that carry only the new text, terminals that catch up from
where they left off, flow control for terminal output, hidden terminals that
are sent nothing, pull request pushes that name what changed, heavy libraries
and agent SDKs loaded on first use, Git status driven by file watches, a cap
on running extension workers, and a quick test that skips a tool hook nobody
listens for.

## Owner rulings, 2026-12-09

- Earlier rulings do not hold this work back. The ruling of 2026-09-27 that
  loads Monaco before the window is shown is set aside.
- The performance, memory and reliability checks run in a nightly suite that
  reports regressions and blocks nothing. Pull requests do not run them.

## Still open

- **Source maps in the shipped app.** Minifying the main and server bundles
  needs source maps for readable stack traces, and the maps add to the
  download. The recommendation is to ship them.

## Lessons taken into this plan

- Measure before and after on one machine, in alternating runs. A single
  timing says nothing.
- Counts (bytes, renders, calls) are the same on every run. A timing needs
  two commits compared on one machine.
- A nightly check that fails without anyone noticing is worse than none. Its
  report has to say plainly when a run did not do its work.
- A test of the wire has to ask for data the way that real clients ask. A test
  that asks the old way lets a gain slip back without failing.
- Splitting the first bundle into many small pieces can make a cold load
  slower. Measure a split before keeping it.
- Compression on a loopback connection costs more than it saves.
