# Wire compatibility

BuildDog talks to software it does not ship with: another BuildDog on your tailnet,
the phone app, and the extensions people install into it. Both ends update on
their own schedule, so neither can assume the other is the same build. This
file is the policy for what that obliges you to do when you change something
that crosses the gap.

It is short on purpose. The one thing it must get across: **a wire format is not
a private data structure, and changing one is not a local edit.**

## What is versioned

| Wire                                                                                  | Version                                 | Window                                            | Declared in                                        |
| ------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------- | -------------------------------------------------- |
| Tailnet transport — a paired phone or BuildDog reaching this one                      | `TAILNET_TRANSPORT_VERSION` (integer)   | current only (3)                                  | `src/main/automation/tailnet/tailnet-routes.ts`    |
| MCP                                                                                   | dated strings, newest first             | every entry in the list                           | `src/shared/mcp/protocol.ts`                       |
| Extension manifest — an installed extension's `extension.json`                        | `engines.studio` (`>=x.y.z`)            | every manifest up to `BUILDDOG_EXTENSION_VERSION` | `packages/extension-sdk/src/extension-manifest.ts` |
| BuildDog protocol — a client on BuildDog's owner socket (`@builddog/studio-protocol`) | `STUDIO_PROTOCOL_VERSION` (integer)     | `STUDIO_PROTOCOL_MIN_SUPPORTED` .. current        | `packages/studio-protocol/src/handshake.ts`        |
| Embed `postMessage` — a page framing an embedded conversation (`se.embed`)            | `EMBED_PROTOCOL_VERSION` (integer, `v`) | current only (one version of slack when 2 ships)  | `src/renderer/src/web/embed/embedProtocol.ts`      |

`mobileControlWorkspaceSnapshotVersion` was once near these and was **not** a
wire window: it versioned the mobile snapshot's `workspaces` detail body and
left the wire with it in v4. The mobile-control wire itself, with
`mobileControlProtocolVersion`, went on 2026-11-12: see "The phone's reads are
BuildDog protocol methods" below.

The tailnet transport carried a capability list beside its version until
transport 3 (2026-11-14). What a paired device may ask of a BuildDog is now the
BuildDog protocol's to say, on its welcome; see "Capabilities, not version
arithmetic" below.

Three wires between this app and the BuildDog server trees it installs on a WSL
distribution or an SSH machine are private and are not in this table: the
bootstrap envelope, the front door's proof preamble (`FRONT_DOOR_PROOF_VERSION`)
and the SSH relay's multiplexer (`MUX_VERSION` in
`resources/wsl-server/relay-mux.mjs`). Both ends are this app's own build: the
tree is installed per app version and checked by digest. An SSH machine can run
another version's server (a newer desktop installed it); its `run/server.json`
says the BuildDog protocol window it speaks, and the desktop attaches it when that
window meets its own, upgrades an older managed one, and otherwise refuses in
words (`locateServer` in `src/main/environments/ssh/ssh-connect-script.ts`). An
upgrade that does not start falls back to the previous server and is not
retried on its own (`run/update-failed.json`). Bump `MUX_VERSION` whenever a
frame does. A number once on `main` is spent, even before a release, since a
nightly may already carry it: two changes made side by side take one each.

The control channel between the desktop app's main process and its own BuildDog
server (`SERVER_METHODS`, `SHELL_METHODS` and `SERVER_EVENTS` in
`src/server/desktop/server-methods.ts`) is private too: main forks that server
from the same build at every start, so both ends always match. A change to it
needs no bump.

There was a fourth, the conversation backend wire (`BACKEND_WIRE_VERSION`, last
9), which carried a WSL distribution's chats to the desktop's router while a
per-distribution switch sent them there. It went on 2026-11-13 with the router
and the switch: every WSL chat is the
distribution's own BuildDog's, reached on the BuildDog protocol like an SSH
machine's. The front door's purposes are now `studio` (the desktop's owner
connection), `ws` (2026-11-13): a window's socket, which the desktop's
loopback route for that machine carries to the server's own window listener,
and `agent-state` (2026-11-14): a WSL distribution's terminal agents' phase
reports, which its BuildDog relays to the desktop that holds it as lines, and
which any other server ends at once (`FrontDoorPurpose` in
`src/server/wsl/front-door-proof.ts`). The proof says only that the stream
came through the front door; the listener admits a window's socket by the
ticket it minted, as it admits a local window. A server tree refuses an
unknown purpose in words, and the desktop updates it.

A session's summary, which every BuildDog pushes with every chat event, carries
three optional clocks a reader must not count on: `lastTurnEndedAt` (when
the agent last finished a turn), `turnStartedAt` (when the turn now running
began) and `waitingSince` (when the chat began waiting on the person, by the
time of the approval or question that stopped it; absent while nothing is
asked). Each is additive, with no bump: a server of the same wire version
built before one existed leaves it out, and the desktop reads that absence
as it did before the member: a "working for" count and the next chat that
needs you (`nextWaitingChat.ts`) both fall back to `updatedAt`. A fourth,
`workingSince` (2026-10-20: when the chat's current stretch of work began,
held through the turns it opens by itself while a background agent or a
monitor works; present only while the summary reads as working), is additive
the same way: a server built before it leaves it out, and the desktop counts
"working for" from its own reading of the turns, as it did before.

The summary also carries `fileActivity`: the files the chat's tool calls are
reading and editing, and the ones they finished with in the last minute, which
the Files tree marks. It is additive in the same way. A server built before it
leaves it out, and the tree reads that as an agent touching nothing: the tree
draws no trail for that chat, and nothing else reads the member.

A conversation search hit carries `from`: who wrote the matching words (the
person, the agent, or BuildDog). It is additive in the same way. A server built
before it leaves it out, and the palette still shows the match, without the
"You:" or "Agent:" in front of it, ranked after the hits that say.

So is `backgroundTasks`: the shells, monitors and workflows the chat's process
still runs after its turn ended, which a `session_updated` event carries as the
whole list each time it changes. A server built before it leaves both out, and
the desktop reads that as nothing running: a monitor does not keep the chat
working, the composer names nothing it waits on, and that server's own idle
sweep is the one that decides whether its child lives. Stop between turns is the
same `interrupt` the wires already carry: a server built before it answers as
it always did, that the session has no active turn, and the chat says so.

So is `goal`: the goal a Codex chat keeps working toward by itself, which a
`session_updated` event carries when it changes, and as null once there is
none. A server built before it never sends it, and its chats have no goal to
show. A client built before it skips the member, as it skips any it does not
know; the turns Codex starts toward the goal reach it as `turn_started` with no
`user_message` before them, which every client already takes for a turn an
agent carried on with by itself. That event's `follows`, the turn it came
straight after, is read by the desktop's own runtime and by nothing else.

So is `workflow_updated` (2026-12-04): where a workflow a Claude chat's agent ran
stands, its phases and agents as the runtime reported them, which a client folds
into the chat's workflows. Each event carries the whole workflow, so a client
that holds only the latest page still draws it. A server built before it never
sends it, and its chats show the Workflow call as a plain step. A client built
before it skips the event, as it skips any type it does not know; it still sees
each workflow agent's steps as a lane under the Workflow call, and the workflow's
task in `backgroundTasks` as before (its kind stays `task`, so an older reader
keeps counting it as work that wakes the agent). Stop on a workflow is the
`stopSubagent` command every wire already carries, naming the Workflow call; a
server built before it answers that no such agent runs.

## The support window

The tailnet transport has **no slack** since transport 3 (2026-11-14), which
took away every route a build on 2 drove its chats with: the conversation
lane, the change feed and the canvas lane. Anything else is refused at the
handshake, by a named error that says both what was seen and what is supported.

- Tailnet: `checkTailnetTransportVersion` in `tailnet-routes.ts`, applied in
  `readRemoteIdentity` (`tailnet-remote-client.ts`). A machine outside the window
  is reported unreachable with the reason, and shown as such in the Remote panel.
- A phone or desktop from before transport 3 that still asks for a retired route
  (`/tailnet/v1/conversation`, `/events`, `/canvas`, `/upload`,
  `/conversation-image`, `/conversation-files`, `/conversation-commands`) is
  answered `426 client_update_required` with a sentence telling it to update
  (`TAILNET_RETIRED_PATHS`). An older phone's own reading of `health` already
  says "Update the app".
- Skew between current builds is met inside the BuildDog protocol's handshake
  (`checkStudioProtocolVersion`, below), which is where every paired client's
  chats, boards and reads now travel.

One version, and not more, because the second version back is one this tree no
longer has to be able to produce, and a window wider than the shapes anyone
tests is a promise that quietly stops being true.

The window is also why the **refusal must name both numbers**. "Unsupported
protocol version" alone cannot tell someone which of their two installs to
update, which makes it a support thread instead of a fix.

## Capabilities, not version arithmetic

Where the question is "can this peer do X", ask the capability list, not the
version integer. A capability list is what the peer says about itself now; a
version is a proxy for it that goes stale in three ways — a feature can be
back-ported to an older version, withdrawn by a build that keeps the version, or
shipped behind a setting.

A BuildDog says what it serves on its protocol's welcome: the BuildDog
capabilities (`STUDIO_CAPABILITIES`) and, for chats, the conversation
capabilities `@builddog/conversation-protocol` names. A client asks the
welcome (`client.supports`), never the version. A capability a BuildDog does not
list is one it does not serve, and a client offers nothing that needs it.

This is what lets the version window stay narrow while the wire keeps growing: a
**purely additive** feature ships as a capability with no version bump at all, so
no peer is refused over it.

The tailnet transport's own list (`TAILNET_CAPABILITIES`, on `health`, the
pairing answer and `identity`) went with transport 3 (2026-11-14), and so did
the names it carried for New chat on another machine (`new-chat-worktree`,
`new-chat-effort`, `cli-runtime-catalog`, `new-chat-worktree-name`,
`new-chat-in-worktree`, `new-chat-no-project`, `workspace-extensions`,
`new-chat-skills`, `chat-create-pull-request`): a BuildDog that serves
`conversation-create` takes `worktree`, `worktreeName`, `inWorktree`, `effort`,
`skills` and `noProject` on `conversation.create`, and `cliRuntimes.list`
answers each CLI's catalog. A BuildDog that also serves `new-chat-folder`
(2026-11-25) takes `folder` in place of `workspaceId`: New chat's folder on
another machine, browsed or typed, that no workspace there names yet; a client
offers a typed folder only to a BuildDog that says it. A BuildDog that serves
`new-chat-folder-browse` (2026-12-08) answers `files.listFolders`: the folders
inside a folder there, with `~` read as its home folder, which New chat's
folder field lists as a path is typed in it. It is held as a create in that
folder is (`conversation:create`; any folder for an owner, and only a folder
BuildDog knows it may change for any other client), so no client lists where it
could not start a chat. A BuildDog before it is not asked: the field there
takes a typed path and lists nothing, as it did. A BuildDog that serves
`new-chat-mode` (2026-11-28) takes `mode` (`plan` or `ask`; `default` is the
same as none) on `conversation.create` and holds it on the chat for every
turn. A BuildDog before it reads the create without the member and would start
the chat writable, so the client runtime refuses a create with a mode to it
(`unsupported_mode`) before anything is sent, judged on each connection's
welcome. A BuildDog that serves `caller-limit` (2026-12-03) takes `limit` on
every command method and on `conversation.create`: the loosest preset the
caller may drive a chat at (an agent another machine calls for over its owner
connection), which it holds the call to beside the connection's own ceiling,
and checks again as the command runs. A BuildDog before it reads the call
without the member and would carry it out under the connection's ceiling
alone, so the client runtime refuses a call with a limit to it
(`ceiling_exceeded`) before anything is sent; an agent here asked to drive
a chat on such a machine is told to update it. An agent on a desktop drives
a chat on a paired desktop the same way (2026-12-11): the same methods, with
the same `limit`, on the connection the desktop's pairing already opens
(`/tailnet/v1/studio`), so nothing was added to the wire and no capability
gates it beyond those each method already has. The paired desktop holds each
call to the pairing's grant, and a chat is named to it by its chat and agent
ids alone, never by a folder, which it takes only from its own owner. A BuildDog that serves
`chat-containers` (2026-12-10) takes `container` (`{ place }`, where `place`
is `{ kind: 'local' }` or `{ kind: 'ssh', machine }`) on `conversation.create`:
its desktop makes the chat a fresh container of its own at that place, clones
the project there from its `origin` remote, and starts the chat in it. The
answer's `conversation.container` names the container's machine and the
environment id of its server. A create with `container` takes no `worktree`,
`worktreeName` or `inWorktree`. A desktop says the capability wherever it
makes containers: always since 2026-12-10, but on Windows only with SSH
machines turned on (before that, only with SSH machines turned on anywhere).
A client never sends `container` to one that does not, since a BuildDog before
it would start the chat where it is. Every `conversation-`
capability a BuildDog advertises
is one `@builddog/conversation-protocol` names, since its welcome lists
them from the package (`studioRpcConversationCapabilities`).

A paired machine's usage, for a desktop's Usage dashboard, is that machine's
BuildDog's `usage.rows` (2026-11-12, `chat-stores`, `workspaces:read`) on its
`/tailnet/v1/studio`; the `usage.report` gateway tool and the `usage-report`
tailnet capability it replaced are gone. The answer carries a `version` of
its own (1), which moves only for a change an older reader would misread,
beside rows of `[hour, agent, sessionIndex, model, input, output, cacheRead,
cacheWrite, requests, reportedCostUsd, speed?]` and the hashed session ids
they point into; a member added later is optional, and a reader skips a row
it cannot read rather than the answer. A window too large for one answer ends
on an hour and names `nextFrom`, where the next call starts. A machine whose
BuildDog does not serve it is one to update; one that sends an answer of
another `version` counts nothing from it and says the same. The desktop
asking prices the rows itself, so two machines on different price lists
still agree. A desktop that asks with `tiers: true` (2026-12-09) is sent two
more members on the rows that have them, `cacheWrite1h` and `over` (the part
of the cache writes that went to the one-hour cache, and the prompt size in
thousands of tokens that the row's requests ran past), with `''` for a
standard `speed` before them. An older desktop does not ask and is sent rows
as before, because it would skip a row whose eleventh member is not a speed;
an older machine ignores `tiers`, and its rows are priced as before: every
cache write at the five-minute rate, and no long-context price.

A window's own `usage.report` (2026-12-09) may ask with `quick`, which answers
at once from the last read of the logs and says `scanning` when a read is
running behind the answer, and then with `wait`, which answers after that
read. A client that sends neither is answered as before, after the first read
of a run. A BuildDog that knows neither ignores them and answers after its
read, with no `scanning`, so the window draws that answer and asks no more.
`agents` counts some agents alone, and an older BuildDog ignores it and counts
every one; a window that sees more than the agent it asked for in the answer
stops offering the filter. The report's `costByKind` and `costBySpeed` are optional, and a
window shows nothing for a BuildDog that sends neither.

A machine's Canvas boards reach another device on the BuildDog protocol
(`canvas.*`, capability `canvas-boards`, 2026-11-13); the `canvas` socket and the
`canvas-machine-boards` and `canvas-live-boards` tailnet capabilities it replaced
are gone, and the agents' `canvas.*` tools are no longer served to a device token.
`canvas.list` answers every board on the machine with its project, `here`,
`workspaceId` and `id`; `canvas.picture` draws one by its id or path. A board is
opened by following `canvas.board`, which opens it as a subscriber of the
machine's one canvas service and pushes only notices (opened, a revision, who
holds the pen); the scene is read with `canvas.read` and its pictures by id with
`canvas.files`, so each picture crosses once. A change goes inline up to 768 KB
and otherwise in `canvas.stage` parts first, then `canvas.commit` under a command
id. `canvas.openRequests` tells a device an agent's `canvas.open` in the
workspaces it follows. Looking needs `workspaces:read` (a device's
`workspace:read`); `canvas.commit`, `canvas.stage` and `canvas.takePen` need
`workspaces:operate` (`workspace:operate`). Only a BuildDog given the machine's
canvas service advertises `canvas-boards` (a desktop: its server reaches the
shell's canvas service over their control channel); a client of one that does
not says to update or open BuildDog there.
There is no fallback to the old socket or tools: a machine on an older build
shows its boards to a current desktop or phone once it is updated.

The files a chat's agent showed in the chat (`file.view`) are read and saved
on the chat's BuildDog with `fileViews.read` and `fileViews.write` (capability
`file-views`, 2026-11-21; `conversation:read` and `conversation:operate`), by
the chat's key and the path the agent showed. It is additive: a BuildDog built
before it does not list the capability, and a client says to update it
rather than open the view; a client built before it draws the call as a step.

What a chat's editor shows (`editor.open` and `editor.open_diff`) is a record
of the chat on its BuildDog, read with `editorState.read` and, for a diff,
`editorState.diff` (capability `editor-state`, 2026-12-13; both are
`conversation:read`). Its files are read and saved with `fileViews.read` and
`fileViews.write`, as the files that a chat showed are. It is additive: a
BuildDog built before it does not list the capability, and a client then shows
nothing in its editor; a client built before it draws the call as a step.

The surfaces that a chat's agent draws in its chat (`surface.show` and
`surface.ask`) are records of the chat on its BuildDog, followed with
`agentSurfaces.surface` and pressed with `agentSurfaces.act` (capability
`agent-surfaces`, 2026-12-08; following is `conversation:read`, and a press
is `conversation:operate`, as a send in the chat is). It is
additive: a client draws the call as a step where the chat's BuildDog does not
list the capability, and a client built before it draws the call as a step.

The programs a BuildDog's agents started on its machine and left running (a dev
server, a headless browser, a script's helper) are read with `processes.list`
and stopped with `processes.stop` (capability `processes`, 2026-11-24; an
owner's, `workspaces:read` and `conversation:operate`). The list is read from
the machine's processes on each ask, by the agent identity every process an
agent starts inherits; a row names a process by its pid and the second it
started (`<pid>-<second>`), and a stop reads the machine again and signals only
that same process, still carrying an agent's identity. A BuildDog that cannot
read its processes (Windows) advertises the capability and answers the list
`unavailable: 'platform'`, which a client says in words. It is additive: a
BuildDog built before it does not list the capability, and a client offers no
Processes list for it.
`browser-tabs` (2026-11-24) adds `browserTabs.list` (`workspaces:read`) and
`browserTabs.close` (`workspaces:operate`): the pages open in a desktop's
built-in browser across its chats, each with its clocks and whether it is
making sound, and one closed as its pane's close button closes it. Reached by
scope, so a paired device sees and closes them (a connection other than an
owner's reads each address without its query, fragment or userinfo, and each
title as its other reads are redacted); offered only by a desktop
whose shell has the browser pane. A BuildDog before it does not list it, and a
client shows no tabs for it.

A Settle or Snooze from a chat's row carries the chat as the row drew it
(capability `chat-rest-seen`, 2026-11-28): `conversation.settle` and
`conversation.snooze` take `seen` (`settledAt`, `snoozedUntil`, and
`activityAt`, which `workspaces.list` rows and `conversation.list` threads now
list), and a settle may take `lastInputAt`, the asking window's last keystroke
in the chat (never moved past the BuildDog's own clock). The chat's BuildDog
refuses the change `conflict` when the chat reads otherwise now or has had
activity since. It is additive: a BuildDog before it does not list the
capability, and a client sends neither member to it, so the change is decided
on the chat as it stands there, as before.

Each agent runtime's global instructions file is kept the same across the
paired machines that turned sync on (capability `agent-sync`, 2026-12-06).
A machine reads another's sync with `agentSync.versions`, which answers
whether sync is on there and, for each item, its version: an id of its own,
a SHA-256 checksum, up to 64 earlier versions with their checksums
(`lineage`, its parent first), the ids of versions on other machines that
held the same contents (`aliases`), and when it was made. Versions are told
apart by id, so contents that go back to an earlier state are still a newer
version. A version names no machine. `agentSync.read` gives one
instructions file's text, and only a file of UTF-8 text up to 1 MB is
synced. Both need `workspaces:read` (a device's `workspace:read`), and a
machine with sync off answers no versions and no file. Items are named
`<kind>:<name>`, as `instructions:claude-code`.

Each agent runtime's whole setup is kept the same across those machines
(capability `agent-sync-setups`, 2026-12-14). A setup is one item, named
`setup:<runtime>`, whose version is a checksum over a fixed list of files in
that runtime's folder in BuildDog's own setup. `agentSync.readSetup`
(`{ item }` to `{ version, home, files }`) gives every file at once, each as
a path relative to the folder, its bytes in base64 (so a file need not be
UTF-8 text), and whether it is executable, up to 8 MB and 4000 files. The
executable bit is not part of the checksum, because Windows reports none. A
machine that takes a setup sets the bit where it arrives set, and never
clears it. Symbolic links are neither offered nor followed. `links` lists
the paths that are links on the sending machine, and the machine that takes
the setup leaves its own files under those paths as they are. `home`
is the sending machine's home folder, which the machine that takes the setup
swaps for its own in full paths. Logins, history, sessions and caches are
never in a setup, nor are the entries that BuildDog writes for itself, nor
the settings that stay on each machine (Codex's trusted projects, the
parts of `.claude.json` other than `mcpServers`, and Claude's plugin records,
since Claude installs plugins from `settings.json`). It is an owner's
(`files:read`, with `machine:operate`), because a setup holds the keys of MCP
servers and hooks that run commands. The newest version always wins: a
machine takes a newer version without asking, takes the later of two
versions that were changed beside each other, and of two first versions
takes the older one, so a machine that turns sync on takes the setup that
the other machines already share. Matching checksums write nothing.

`agentSync.state` and its push `agentSync.changed`, and
`agentSync.setSettings`, are an owner's too, and a paired desktop or phone
reads and changes a machine's sync with them. `agentSync.setSettings` takes
`enabled` only. `agentSync.compare` and `agentSync.apply` are gone, along
with the choice to apply updates by hand. A remote machine never writes a
file. The machine that has the setup reads the other's and writes its own.

It is additive. A machine with `agent-sync-setups` still answers
`instructions:<runtime>` items through `versions` and `read`, and syncs
only the instructions file with a machine that lists `agent-sync` without
`agent-sync-setups`, as before. A machine built before `agent-sync` does not
list it, and one that does skips it without asking.

A machine says which files sync took from a paired machine and wrote there
(capability `agent-sync-taken`, 2026-12-14). Its push `agentSync.taken`
carries `{ machineName, files }`, once for each sync that changed files,
with each file as a full path on that machine and the name that a person
reads, which is the path from the agents' folder in BuildDog's setup
(`claude/CLAUDE.md`). A file that the take left the same is not listed, and
neither is one that it removed. It is an owner's (`files:read`), as the
rest of sync's state is, and the desktop's own window is the one that
follows it, to show the files and open them. A BuildDog before it does not
list it, and a window says nothing there when a take changes files.

A machine's first-run setup can bring the person's existing agent setup
into BuildDog's own folders, once (capability `agent-setup-import`,
2026-12-14). `agentSync.importOffer` (`{}` to `{ state, runtimes }`) says
whether the import is still to be answered (`offered`) or has been
(`done`), and lists each runtime whose global folder has something to bring:
its name as its folder in BuildDog's setup is named (`claude`, `codex`), its
global folder written from `~`, and what it holds (its instructions file and
how many skills, plugins and MCP servers). `agentSync.import`
(`{ commandId, runtimes }` to `{ imported }`) copies the runtimes named and
answers the import for good. Naming none is the person saying no. Once it
is `done`, and on a machine whose agents use the person's global folders,
it is refused `conflict`. An upgrade from a build before it imports by
itself, with no screen, and the offer then reads `done`. The import never
replaces what BuildDog's folder holds. One that fails part way is tried once
more at the next start, and the offer reads `done` meanwhile. Both methods are an
owner's (`files:read` and `settings:write`), because they read the person's
own agent folders, which hold the keys of MCP servers and hooks that run
commands. It is additive: a BuildDog before it does not list the
capability, and has no import to offer.

The conversation import reads every agent whose saved sessions BuildDog can
read and resume (capability `conversation-import-every-agent`, 2026-12-14).
`conversationImport.scan` lists OpenCode's and Grok's sessions beside Claude
Code's and Codex's, so `source` may also be `opencode` or `grok`, and each
session carries `size`, the bytes that a copy of it into BuildDog's folder takes. An import
copies each session into BuildDog's own folder for its agent before it makes
the chat, except on a machine that uses the person's global folders. It is
additive and needs no bump. A BuildDog before it lists only Claude Code and
Codex, with no sizes, and a client then shows the counts without sizes.

A chat's container takes the agents' setups of the desktop that made it
(capability `container-agent-setups`, 2026-12-14). Only a server in a
container that BuildDog made offers it. The desktop stages the setups as one
upload (`uploads.begin` with `purpose: 'file'` and the media type
`application/json`), whose JSON is `{ home, setups }`. Each setup is
`{ item, folder, files, links? }`, with `files` and `links` as in
`agentSync.readSetup`, and `folder` the runtime's folder on the desktop.
`agentSync.receiveSetups` (`{ commandId, uploadId }` to `{ applied, failed }`)
spends the upload, once per command id. The container writes each setup into
the folder that its agents read, which is in the volume of sign-ins that the
containers on its Docker host share. It writes the files as a machine that
takes a synced setup does, and swaps the desktop's home folder for its own.
A full path, or a path from `~` or `$HOME`, that names the runtime's folder
on the desktop is written as the runtime's folder in the container. Logins
and the other parts that stay on each machine are kept, and a runtime that
is not listed is left as it is. It is the owner's alone (`settings:write`),
because the desktop reaches its container as the owner and a setup holds the
keys of MCP servers and hooks that run commands. The desktop sends what sync
would offer, so a desktop in global mode sends nothing. A container never
sends a setup back. A symbolic link in the desktop's setup is sent as the
file or folder that it leads to, since a container has none of the person's
dotfiles. The desktop's settings go into its containers whole, so a setting
that only works on the desktop, such as a helper that reads a key from the
desktop's keychain, can break the agents in a container. It is additive: a
container whose server is older does not list the capability, and keeps the
setup that its volume holds.

A desktop shares the places that it knows with the owner's other devices
(capability `shared-places`, 2026-12-12). `places.list` (`{}` →
`{ lists, records }`) answers the desktop's own list of places and the lists
that it learned from the owner's other machines. A list belongs to the machine
that added its places (`addedBy`), carries the time that machine last changed
it (`at`), and names each place by its server's environment id, with its kind
(`tailnet`, `ssh`, `wsl` or `container`), its name, the time it was added, and
how it is reached: a tailnet listener, an SSH destination as the person typed
it, or the machine that runs it (`via`). No entry holds a key, a token or a
login, and a reader refuses an SSH destination that starts with `-`. A device
keeps one list for each owner, the newest that it heard, so a place that its
owner removed leaves every device when the owner's newer list arrives. The
records of a revoked device and of a forgotten place travel beside the lists:
every record is kept, and for one id the newest wins. A place is hidden while a
forget record of it is newer than the time it was added. Only the owner's
own connection may ask: a desktop window, an owner's browser tab, and a paired
device that holds `machine:operate`. Any other client is refused
(`owner_required`). The push `places.changed` carries the same answer whole on
every change, to the owner's connections only. A desktop's
server asks each paired machine on which it holds `machine:operate` when that
machine is reached, merges what it hears, and keeps it in `shared-places.json`
in its data folder. It never takes another machine's copy of its own list. A
WSL distribution's or an SSH machine's BuildDog does not list the capability.
It is additive: a machine built before it does not list the capability, and
one that does skips it without asking. The list only names places.

The owner's desktops keep the same name, kind and colour for each machine
(capability `machine-marks-sync`, 2026-12-14). `machineMarks.list` (`{}` →
`{ entries }`) answers every mark that a desktop trades, and
`machineMarks.offer` (`{ commandId, entries }` → `{ taken }`) hands a desktop
marks that changed elsewhere. An entry is `{ id, mark, at }`: the machine's id
as the sender keys it, its mark or null for one returned to its defaults, and
the time of its last change. The sender names itself `tailnet:<its short host
name>`, and a desktop reads that id as its own (`local`). Only paired machines
(`tailnet:`) and SSH machines (`ssh:`) are traded; a WSL distribution's id
names a different machine on each Windows desktop. For each machine the later
change wins, and a time more than five minutes ahead of the reader's clock is
not taken. A mark set before the capability has no time: it counts as older
than any change, so it spreads to a desktop that has no mark for that machine
and replaces none. Both methods are the owner's own connections' only. A
desktop's server offers each change at once to the paired machines on which
it holds `machine:operate`, and lists their marks each time one is reached.
The times are kept in `machine-mark-sync.json` in its data folder. A phone
renames its desktop with `launchSettings.update`, which the desktop then
offers on. A WSL distribution's or an SSH machine's BuildDog does not list the
capability. It is additive: a desktop built before it does not list it, and
one that does skips it without asking.

A desktop that learns a machine on the tailnet from the list asks to be
introduced to it (`places.introduce` and `places.admit`, under the same
capability, 2026-12-13). This is the one way in that is not decided at a
desktop window. The device asks a machine that listed the place, with
`{ commandId, placeId }`. Only a paired device that holds `machine:operate`
there may ask, and never one that was itself introduced, a browser tab or a
window. That machine asks the place with `{ commandId, deviceName, node }`
over its own pairing, which must hold `machine:operate` there and must be a
direct pairing. The place mints a device with `machine:operate` alone, bound
to the tailnet node that the introducing machine had bound the device to, and
records it as `introduced` by that machine (`origin.introducer`). A second
introduction of the same node by the same machine replaces the first. The
answer carries the new device's token back on the same two connections, and
the device keeps it as a pairing whose `pairedVia` is `introduction`. Such a
pairing is not listed in the device's own list and never introduces others.
The device asks in the background, one place at a time. A place that was
refused is not asked about again until the list changes, and a place whose
introducer was away is asked again when a paired machine is next reached.
Settings shows an introduced device with the machine that introduced it. A
machine built before it does not answer the methods, and an introduction
through it is not offered.

The owner revokes a device and forgets a place on every machine with
`places.record` (`{ commandId, kind, id, at? }` → `{ lists, records }`, under
the same capability, 2026-12-13), and reads where each revoke has reached with
`places.revokes` (`{}` → `{ revokes }`). Both are the owner's own. A revoke
record names the tailnet node that the device is bound to, because a device
has a different pairing on each machine. A machine that writes or first hears
one revokes every device bound to that node that was paired before the record.
A device paired later, such as the same phone paired again, is kept, and so is
a device that a revoked one introduced. A pairing that is not bound to a node
yet cannot be matched, and goes only where the owner revokes it. A forget
record names the place's environment id. A machine that writes or first hears
one drops its own pairing with the place, made before the record, and the
desktop forgets the SSH machine that it keeps for it. The machine where the
owner acted tells every paired machine that is on at once, and each other one
when it is next reached, keeping the record's time. Revoking a device in
Settings writes the record. A machine that is off still lets the device in
until it hears the record, so removing the device from the tailnet is the only
instant cut. A machine built before it does not answer `places.record`, and
the record reaches it only when it is updated.

A chat's own container says how its making goes, step by step (capability
`chat-container-setup`, 2026-12-11). A client that asks for a container
subscribes to `conversation.containerSetup` with the `commandId` that it then
sends with `conversation.create`. Each push is every step taken so far, in
words, the newest last: getting the image, installing the agent, starting the
container, cloning the project and starting the chat. The create's own answer
says how it ended, as before. The desktop's shell tells its server each step
over the server's event `chat-containers.setup`, and the server keeps them
only while the create is under way. It is additive: a desktop built before it
does not list the capability, and a client shows only that the chat is
starting, as it did.

Bump the version instead when the change is not additive: a field that changes
meaning or type, a field that is removed, a response whose shape a peer is
already parsing. Nothing a capability flag can describe should bump the version,
and nothing a capability flag cannot describe should ship without one.

## The extension host API

An extension is a folder with an `extension.json` at its root, built against
`@builddog/extension-sdk` and run by whatever BuildDog later loads it, so the
contract between them — the manifest's fields, the `mount(root, studio)` a
panel, door or settings section exports, the `activate(studio)` its worker
exports, the `studio` objects (the frame's `ExtensionMountContext` and the
worker's `MainHost`) and the services behind the SDK's `get*Service` helpers —
is a wire in the sense of this file. A surface's `studio` also crosses one: its
calls travel as `postMessage` envelopes to the window that drew its frame, and
on to the BuildDog as `extension.call`.

- **The manifest.** `extension.json` (`manifestVersion: 1`) is validated by
  one strict validator in the SDK, which the app, the CLI and the templates all
  run (`validateExtensionManifest`). Unknown keys are refused at every level, a
  contribution point above the extension's `tier` fails, and the points held
  for later formats must be empty. A field table drives the validator, the JSON
  Schema the SDK ships (`extension.schema.json`) and the reference in
  `packages/extension-sdk/guide/manifest.md`, so the three cannot disagree.
- **The version.** Each field carries the BuildDog release that first reads it.
  extension.json is read from BuildDog 0.13.0 (`EXTENSION_MANIFEST_SINCE`). An
  extension declares the oldest BuildDog it runs on as `engines.studio`
  (`>=x.y.z`); the author's check holds that to the newest field it uses, and
  a BuildDog refuses one asking for more than it reads
  (`BUILDDOG_EXTENSION_VERSION`), naming both versions. There is no host API
  integer any more.
- **Adding to the format.** A new field, contribution point, icon or command
  action is additive: it gets its own `since`, and an extension that uses it
  raises `engines.studio` to match. Changing what a field means, or removing
  one, is a new `manifestVersion`.
- **Capabilities.** `studio.supports(name)` answers what the running host
  provides now, from the table in `src/shared/modules/host-api.ts`
  (`hostSupports`). An unknown name answers `false`, so an extension may probe
  for capabilities newer than its SDK. A capability joins the table in the
  same change that makes it real.
- **Install keys.** An extension is installed under `<publisher>.<id>`, the
  publisher derived from where it came from (`local` for a folder). The key is
  the extension's id on the BuildDog protocol (`extension.*`'s `moduleId`), its
  folder under the extensions root, and the namespace of what the shell
  registers for it.
- **Signatures.** `extension.sig` beside the manifest holds the sha256 of every
  file the extension ships (extension.json included) and an ed25519 signature
  over them. It is a badge: a signature by a trusted publisher key shows as
  verified. A signature its files do not match keeps the extension from
  running; no signature lets one run.
- **Permissions and approvals.** `permissions` is a closed vocabulary
  (`EXTENSION_PERMISSIONS`), and every host method an extension can call has a
  row in the SDK's table (`EXTENSION_HOST_SERVICES`,
  `EXTENSION_MAIN_HOST_METHODS`, and a surface's `EXTENSION_FRAME_METHODS`):
  the permission the extension's approval must
  hold, and what whoever invoked it must hold, in the BuildDog protocol's
  permission names. BuildDog's gate checks both on every call and answers
  `not_permitted` or `approval_required`. Anything above the `content` tier
  runs only once the person approved its fingerprint (permissions, tier,
  worker, background, and the content of its files); an update keeps the
  approval when it asks for no more. Adding a method adds its row; changing a
  row's requirement is a change to what an approved extension may do, and is
  said here.

### Extension surfaces run in frames (no compatibility)

A panel, door or settings section runs in a sandboxed frame of its own on
every client that draws extensions (owner ruling: there are no users yet, so
nothing keeps the in-window mount). The frame's document is built by the
BuildDog (`extension.frame`, under the new capability `extension-frames`): its
policy (no network, `sandbox allow-scripts`), the theme's tokens and BuildDog's
kit, a bootstrap that builds `studio`, and the extension's verified entry
with the modules it imports, transpiled as written. A
browser loads it from the BuildDog's `/ext-frame/<hash>`, inside the BuildDog's
wrapper document `/ext-frame-host/<hash>` on the same origin, whose policy
(`frame-src` naming that one document, no script) keeps the frame from being
navigated anywhere else; a desktop window,
local or paired, stages it with its shell and loads it from
`studio-ext://frame/<hash>`. The frame speaks an envelope
(`{ se: 1, kind, … }`, `src/shared/extension-frames.ts`) to the window, which
holds it to the frame's budget (64 KiB a message, 120 messages in 10 s) and
passes each host call to the BuildDog as `extension.call`, checked there as the
extension and as that window's connection. The call names its document
(`frame`, the hash `extension.frame` answered with), and is held to what the
approval held when the BuildDog built that document as well as to what it holds
now; a document built before the approval grew, or one this BuildDog did not
build, is refused `frame_outdated`, and the client draws the surface again.
The frame posts `leaving` on `pagehide`, and the window drops its bridge. A
client draws an extension's
surfaces only where its BuildDog offers `extension-frames`; it says nothing
about a BuildDog that does not.

Gone at once, with nothing bridging them: the SDK's `RendererHost` and the
in-window mount, `extension.rendererEntries` (now `extension.contributions`,
which carries no code), `extension.setAppState` (an extension's Settings
values are kept by its BuildDog and written from its frame with `settings.set`),
the host service `extensionUsage.query` (a frame's `usage.query`),
`getAssetUrl` and the `studio-module://`
asset scheme, and the web listener's switch for extension scripts in a
browser tab. New permissions `workspace-files:read` and
`workspace-files:write` give a frame the files of a workspace's folder
(`files.*`), and need `filesystem:read` / `filesystem:write` of whoever opened
the surface. The approval of a `ui` extension says its code runs isolated and
can do only what the person allows, unless it holds `workspace-files:write`,
which is full access; a worker's says full access, as before.

### Custom editors (`extension-editors`)

An extension's `customEditors` open the person's files of a type in a frame
like any other surface (`extension.frame` with `point: 'customEditors'`).
The frame gets the file's content and a version, never its path; the window
that drew it keeps the document, answers its edits (an edit against an older
version is refused `conflict`) and reads and saves the file through the
BuildDog as the frame's own calls (`files.read`, `files.write`), checked as the
extension (`workspace-files:read`, `:write`) and as that window's connection
(`filesystem:read`, `:write`). Those two methods carry bytes in base64 and the
file's sha256, and a write may be conditional on it. A client opens files in
custom editors only where its BuildDog offers the new capability
`extension-editors`; elsewhere the file opens in the text editor. An approval
grows when an update adds an editor, gives one more files to open, or has one
open its files by default where it was only offered.

### Development folders and the extension dev loop (no compatibility)

An extension loads without a build step: a surface's entry and the files it
imports, and a worker's `main`, are read as written, TypeScript and JSX
included. The frame document carries the gathered modules instead of one
bundle, so nothing on the wire names a build. A development folder is a folder
on the BuildDog's machine the owner registers (`extension.devLoad`,
`extension.devUnload`, listed by `extension.devFolders`, each an owner's): it
loads from where it is, after the installed extensions, and again on every
save. `ThirdPartyModuleView.development` marks one, naming its folder only to a
connection that may name any path, and `ExtensionContributions.revision`
moves with every change to an extension's files, so a client that hears
`extension.changed` redraws the surfaces whose revision moved. An install, an
approval or an update now loads live, without restarting BuildDog, and the
clients hear `extension.changed` as before. All of it rides on
`extension-host`, with no capability of its own: a window and its BuildDog are
one build.

A development folder's approval is bound to its real path and its access, not
to its files, and is forgotten when the folder is removed; it never covers an
installed extension with the same key, nor the other way round. An installed
extension's approval still binds its files' content. An approval from one of
BuildDog's own agents (proven by its launch token) is refused.

### The extension catalogue (no compatibility)

BuildDog browses, installs and updates extensions from catalogues: the
official and community ones, read over HTTPS from BuildDog's catalogue
repository, and any the owner adds by git URL (`catalogue.json` at its root,
read at `main`). Format 1 of the catalogue, the kill list, the owner records
and the release lock is the SDK's (`packages/extension-sdk/src/catalogue.ts`,
`catalogue.schema.json`); BuildDog reads a catalogue tolerantly (an entry it
cannot read is skipped) and a catalogue in a newer format is refused with
"update BuildDog". On the wire: `extension.catalogues`, `extension.catalogueEntry`
and `extension.catalogueImage` (read with `extensions:read`), and
`extension.catalogueAdd`, `extension.catalogueRemove`, `extension.installFrom`
and `extension.update` (an owner's, from any client whose grant is the
owner's, a browser tab included). `ThirdPartyModuleView` gains `origin` (the
trust label from where it came from), `killed` and `update`, and its launch
status `killed`. All of it rides on `extension-host`: a window and its BuildDog
are one build, so there is no older peer to serve.

A release of the official catalogue installs without asking for approval,
and so does an official update that asks for more (owner ruling: content and
official extensions install without a prompt); the update's notice says what
it now has. BuildDog approves it only after every check an install makes (the
release, its content hash, its owner and the kill list), for exactly the
fingerprint it installed, so other bytes under its key ask as ever. Community
and added catalogues, git URLs and folders always ask. The official
catalogue, its kill list, its owner records and its release lock are trusted
as BuildDog reads them over HTTPS from the catalogue repository: they are not
signed, so whoever can change that repository's `main` decides what is
official, and what an official update may do.

An extension's publisher is its repository's owner, lowercased, on
github.com (`github.com/acme/notes` is `acme`). On any other host the
publisher is marked and carries the host (`gitlab.com/alice/notes` is
`from-gitlab-com-alice`), and every catalogue, an added one included, must
list an extension under its repository's owner. A publisher allows nothing a
GitHub login could not also be, so the mark is reserved: a GitHub owner whose
name begins `from-` makes no publisher, and cannot install or be listed under
another host's.

### Agent hooks (no compatibility)

A worker extension's `contributes.hooks` lets it check, change or refuse what
the BuildDog's agents and the BuildDog itself are about to do, and hear what they
did. Hooks run on the BuildDog that holds the action, so a client never runs
another machine's extensions. What crosses the wire is small: the
`ExtensionContributionsView` carries `hooks` (each point and its `onError`), so
a client's approval names them; and a save the person makes in an editor is
sent as `files.writeText` with `save` (the workspace it was opened in and its
language), which meets the BuildDog's
`editor.save.before` hooks and may answer the `text` a hook wrote, or refuse
with the new code `refused_by_extension`. There is no capability for it: a
client always sends `save` for a save the person made, as a window and its
BuildDog are one build. A
refusal of any other hooked action (a launch, a workspace, a prompt) comes back
in the refusal that action already had, its words naming the extension. An
approval grows when an update hooks a point the approved version did not.

### BuildDog's events and the person's terminals (no compatibility)

A worker extension's `contributes.events` (at most five) lists the BuildDog
events its worker hears with `studio.events.on`: `workspace.created`,
`workspace.removed` and `workspace.changed` (permission `workspace:read`), and
`agent.status.changed` (`conversation:read`). They are read on the BuildDog
that holds the extensions and delivered there, so nothing about them crosses
the wire to a worker. A surface hears them with `studio.on`: its frame's
`events.subscribe` is admitted by that BuildDog as the extension and as the
connection that drew the frame, and the window then follows the new push
topic `extension.studioEvents` (`{ moduleId, event }`, scope
`extensions:read`, capability `extension-frames`), which the BuildDog holds to
the extension's approval and the connection's grant again at every event. A
paired desktop window hears what its grant reaches; the phone draws no
extension surfaces. `editor.typography.changed` is each window's own and
never crosses the wire.

The new permissions `terminals:send` and `terminals:read` (worker tier only)
give a worker `getTerminalService`: send text to a terminal, open a shell in a
workspace in the background, read a terminal's newest output, and close a
terminal it opened. Every call needs the person at this machine as its
invoker (a paired device, the phone and another app are refused, as BuildDog's
own `terminal.*` methods are owner-only), so nothing about it crosses the
wire either. There is no capability for any of it: a window and its BuildDog
are one build.

### Pull requests, usage limits and opening a chat (no compatibility)

The new permission `pull-requests:read` gives a worker
`getPullRequestService`, which reads the server's own pull request record.
The record reads GitHub by a pull request's URL with that machine's `gh`, so
the answer is the same whichever machine opened the pull request, and nothing
new crosses the wire. An extension's hold on a pull request lives in memory
on the BuildDog that runs the extension and is never written to the table
that the windows read. The pull requests that chats own are unchanged.

`getUsageLimitsService` reads the usage-limit store of the BuildDog that runs
the extension, which holds the limits of that machine's own CLI sign-ins.
Those are the plans that the extension's own chats spend, because an
extension creates chats only on its own BuildDog. It needs the new
permission `limits:read`, and so does the `usageLimit` that a chat's summary
carries. Whoever set the call off needs `providers:read`, as BuildDog's own
`usageLimits.get` does.

The frame method `tabs.focus` resolves a chat among the chat views that the
window which drew the surface holds, through their own transport, so a chat
on a paired machine that the window shows is found as a local one is. It
brings that chat forward in that window alone, only once the chat or file
tab is found, and only while the person can see the surface that asked.
Anything else answers `{ focused: false }`. Before any of that, the window
refuses a call that no press of the person's set off (`not_permitted`): a
frame needs the person's activation while it holds the keyboard, and is admitted once and
then not again for a second (`LINK_OPEN_COOLDOWN_MS`), as a sealed visual's
link is. None of this has a wire capability: a window and its
BuildDog are one build. The host capabilities `pull-requests`,
`usage-limits` and `shape-tokens` answer `studio.supports`.

### Skills and MCP servers from extensions (no compatibility)

An extension's `contributes.skills` and `.mcpServers` replace the plugin bundle
and the provider folder (`~/.builddog/plugins`), which are gone with nothing
reading what they left (owner ruling: there are no users yet). What they hand
agents is projected on the BuildDog the extension is installed on and reaches
the agents and chats that BuildDog runs, so a client never runs another
machine's servers. What crosses the wire is small: the
`ExtensionContributionsView` carries the two lists, so a client's install
review shows a local server's command line and environment. There is no
capability for it: a window and its BuildDog are one build. An approval grows
when an update adds a local MCP server or changes its command, arguments,
environment or the files it runs.

Removed (2026-12-08): model providers that BuildDog called itself with an API
key. That is the two built-in ones, an extension's `contributes.providers`, and
the Settings page where their keys were entered. Chats run on agent runtimes
only. What this means for a peer:

- An extension that still declares `contributes.providers` validates, installs
  and loads as before. The field is checked for its shape and then ignored, so
  nothing is projected and no approval is asked for it. A fingerprint keeps an
  empty `providers:` line, so an approval given before still matches for an
  extension that declared none.
- `ExtensionContributionsView` no longer carries `providers`. A reader that
  expects the list treats a missing one as empty, as the install review always
  did.
- No method left. `providers.list` and `providers.models` answer as they did,
  and `providers.secretStatus`, `.setSecret` and `.clearSecret` stay, because
  an agent CLI's own key (the Z.AI runtime's) goes through them. The types
  keep their members (`StudioProviderType` still names `model-provider`,
  `credentialSource` still names `api-key`), so nothing a peer parses changed
  and no version moved. A BuildDog from now on lists no provider of that kind.
- An older BuildDog on a paired machine may still list one. A newer window
  shows it with the models it was listed with and offers no place to enter its
  key; the key is entered on that machine.
- A chat that was saved with one of the removed providers opens to the state a
  chat has when its provider is not installed, and offers another model.
  `providers.models` for it answers `ok: false` in words.

No MCP value an extension supplies (command, arguments, environment values,
URL) may name a variable or a file of the person's machine (`${NAME}`,
`${env:NAME}`, `{env:NAME}`, `{file:path}`), which Claude Code, Cursor or
OpenCode would fill in from the person's environment; only the
`${extensionPath}` token, which BuildDog fills in, is allowed. A live chat
follows the projection: a server withdrawn since its child started (killed,
switched off, uninstalled, no longer approved, or changed) is dropped before
the chat's next turn, over Claude Code's control channel or by replacing the
Codex app-server, never mid-turn. A CLI launched in a terminal reads the
servers once, at launch, and keeps a withdrawn one until it is started again.

### Where extensions run, and what is not built yet (declared)

An extension belongs to a server, as a chat does. Every BuildDog server holds
an extension host of its own: the desktop app's, one started on its own
(`studio-server serve`), a WSL distribution's and an SSH machine's
(`src/server/extensions/server-modules.ts`, composed by
`src/server/desktop/desktop-server.ts` and `src/server/studio-server.ts`). An
extension is installed on one server and approved there by that server's
owner, over the owner-only lifecycle methods, and its worker, its storage and
the tools that it hands agents run on that machine. A hook guards the chats
of the server that it is installed on, and no other. The approval review names
the machine (`extension.installed` says its name as `machine`), and an
extension's row says that a hook applies to chats on the machine that it is
installed on only. A server in a WSL distribution names its machine by the
distribution ("WSL: Ubuntu"), since the host name that it sees is usually the
Windows computer's. Any other server names its machine by its host name.

An owner installs from a folder on the server's own disk (`extension.install
{ path }`), or, where the server says `extension-upload` (2026-12-11), sends
the folder over its connection: `uploads.begin` with `purpose: 'extension'`
and the media type `application/gzip` stages a gzip-compressed tar of the
folder, with extension.json at its root, in `uploads.append` pieces that each
fit a client frame. Then `extension.install { uploadId }` installs it. Both
are an owner's alone. A paired device, an embed and any other connection that
is not an owner's are refused `owner_required` at the upload and at the
install. No agent tool and no extension host service reaches either. The
server unpacks the archive into a fresh folder under its data directory
(`extension-uploads`), never at a path that the sender names. It writes only
files and folders at relative paths inside that folder, never over one
already there, and it refuses in words an archive that holds an absolute
path, a `..`, a link, a device or any other kind of entry. It also refuses an
archive past `STUDIO_EXTENSION_ARCHIVE_LIMITS`: 32 MiB as sent, 64 MiB of
files unpacked, and 5,000 files and folders. The SDK's templates and examples
are 10 to 20 KB, and a development folder may hold 2,000 files and 50 MiB, so
these leave room for an extension that ships its own dependencies. The server
then installs that folder through the same path as a folder install, so its
digests, the stripping of links, signatures and approvals are the same, and
the answer is `extension.install`'s own. The folder is removed whether the
install succeeded or not. A server before it does not say the capability,
and installs only from a path on its own disk.

The desktop app keeps its extensions in the person's BuildDog folder. Any
other server keeps them in its data directory (`installed-extensions`), so a
server started on the same computer as the desktop does not list the
desktop's. A server started with `--share-desktop-data-dir` hosts no
extensions at all, and says so when it starts: every approval, switch,
setting and storage folder that an extension keeps there is the desktop's.
Its chats and launches are handed none of the MCP servers, skills and
providers that the directory keeps projected for the desktop's chats.
A server with no window of its own refuses
`extension.reportRegistry`. Every server that hosts extensions offers its own
agents the app's tools for them (`src/server/extensions/extension-agent-tools.ts`):
`extension.list` and `extension.status`, `extension.create` and
`extension.guide`, the dev loop (`extension.dev.*`, with `extension.dev.panel`,
which draws a surface panel headlessly on that server), `extension.install`
and `extension.update`. Each acts on that server's own extensions, its own
development folders and its own disk, and none of them approves anything: an
install or a development folder that runs code waits for the person, who
approves it over the owner-only lifecycle methods, as on the desktop. On a
server with no window of its own, `extension.list` reads the modules that its
kernel resolved, since no window reports a registry there, and
`extension.status` reports what each one's extension.json contributes, under
the ids that a window registers it with.
`extension.open` is offered only by the desktop's server, which has a window
to show a panel in (see below). The desktop relays none of its extensions to
the agents in its WSL distributions: not the tools that its extensions add,
and not its own `extension.*` tools, which describe and make the extensions
that run on Windows (`src/server/wsl/wsl-tool-relay.ts`). A distribution's
agents get the tools of the extensions installed in that distribution, and
the `extension.*` tools, from its own server. A desktop window paired with the desktop draws that
desktop's extensions. A browser tab, an owner's included, holds every scope
of its grant, and is refused only the terminals
(`src/server/rpc/studio-browser-reach.ts`). It lists, installs, approves,
switches, updates and removes the extensions on its server, and draws their
surface panels (`ui: "surface"`) through the surface reader and acts on them,
as a window does.

Not built in this platform, and not offered by the SDK:

- opening a panel on a screen from a server with no window of its own:
  `extension.open` is offered only by the desktop's server, and an
  extension's own `openPanel` opens nothing on a standalone, WSL or SSH
  server. `visual.extension_shot`, which draws a frame in a hidden window, is
  the desktop shell's; an agent anywhere sees a surface panel with
  `extension.dev.panel`;
- the CLI's dev loop (`npm run dev`) finding a server other than the
  desktop's by itself: it needs `--data-dir` or `SPRINTENGINE_USER_DATA_DIR`
  naming that server's data directory;
- the components runtime (host-drawn controls an extension declares);
- a command that `replaces` a built-in action: commands bind to the fixed
  list of BuildDog actions;
- signed official lists: the official catalogue, its kill list, owner records
  and release lock are trusted as read over HTTPS from the catalogue
  repository (see the catalogue above).

### Permissions checked at the host; approvals replace trust (no compatibility)

The permission vocabulary changed at once (owner ruling: there are no users
yet), and nothing maps the old names: `filesystem:*`, `process:spawn`,
`network`, `ipc:*`, `module:bridge`, `scheduled-agents.manage`,
`storage`, `secrets`, `github`, `mcp:tools` and `conversation:operate` /
`conversation:read-all` are refused by the validator. Their places are taken
by `workspace:read`, `workspace:operate`, `schedules:own`, `storage:own`, `settings:own`, `secrets:own`,
`notifications:show`, `github:api`, `tools:contribute`, `conversation:own`
and `conversation:read` (every chat, read only). An extension's own methods
need no permission. The services' refusal code `permission_missing` is gone;
a refused call answers `not_permitted` or `approval_required`.

The trust store (`trusted-modules.json`) is gone, and nothing reads it:
earlier grants approve nothing, and every extension above `content` waits for
the person's approval once. Approvals live in the data folder's database
(`extension_approvals`). A bundle's or a provider's signed manifest is trusted only by
a trusted publisher key; the person's grant of a manifest is gone with the
store.

On the BuildDog protocol: `extension.setTrust` is gone, and
`extension.approve {moduleId, fingerprint, commandId}` (an owner's) takes its
place; it is refused when the extension changed since the fingerprint was
shown. `extension.install` answers `approval` (`not-needed`, `pending` with
the `fingerprint` to approve, or `approved` when an update kept it) instead of
`trust`. `extension.installed` answers each extension's `approval` and
`signature` (`verified`, `signed`, `unsigned` or `invalid`) and `signer`
instead of `trust`, `fingerprint` and `trustedVia`; its launch statuses are
`runs_worker`, `runs_without_worker`, `awaiting_approval`, `blocked_invalid`
and `launch_error`, and the resolver's `untrusted` is `unapproved`. A client
and a BuildDog on either side of the change see each other's extensions as
broken or waiting, and nothing says more than that.

### extension.json replaces manifest.json (no compatibility)

The extension format changed at once, with nothing bridging the two (owner
ruling: there are no users yet). A folder with a `manifest.json` is not an
extension: BuildDog does not read it, installs nothing from it and says only
that `extension.json` is missing. Gone with it: `engines.hostApi`,
`HOST_API_VERSION` and its gate (`incompatible_host_api`, `blocked_host_api`),
`requires.hostCapabilities`, `entry.main` / `entry.renderer` / `entry.preload`,
`files` and `signature` inside the manifest, `publisher`, `displayName`,
`defaultEnabled`, `dependsOn`, `conflictsWith`, `category`; the window's
`registerRenderer` and every UI `register*` call (panels, workspace types,
file actions, link providers, notification actions, commands,
Settings sections, nav entries, door badges, top bar items, global and modal
surfaces), `openWorkspace`, `openModalSurface`, `setSurfaceView`; the worker's
`registerMain` and `registerSkills`; and the window-shared React, UI kit and
door shell (`@builddog/extension-sdk/ui` and `/surface`). A worker keeps
`registerMethods` and `registerMcpTools`; the tools it registers must be
declared in `contributes.mcpTools`. (A plugin bundle stopped carrying an
extension here; the bundle itself has since gone, its MCP servers and skills
now an extension's own contributions.)

The BuildDog protocol changed with it, in place: `extension.rendererEntries`
answers each extension's `extension` (its manifest) and `entries` (the source
of each surface's bundle, by path) instead of one `code` bundle and a
`firstPartySigned` stamp; `extension.installed` answers each extension's
`extension` and drops `origin`; `extension.install` answers `strippedLinks`,
the symbolic links left out of the copy; `extension.uninstall` no longer names
a plugin that owns the extension; a module's `version` is an integer for the
app's own modules and a semver string for an extension. With the bundle's
`module` component go the marketplace's module-only fields: a review's
`codeBearing`, a GitHub install's `trustCode`, an installed component's
`trustStatus` and `manifestFp`, and an install's `restartRequired`. A GitHub
repository holding an extension.json is refused with a sentence saying to
install its folder. A provider in the user's provider folder may no longer
name `auth.env`: its key is entered in Settings, and an environment variable
is read only for the providers that ship with BuildDog. A client and a BuildDog
on either side of the change see each other's extensions as broken or absent,
and nothing says more than that.

## The phone's reads are BuildDog protocol methods

What the phone reads of a desktop beside its chats, and the little it changes
there, are BuildDog protocol methods on the desktop's `/tailnet/v1/studio`
(2026-11-12), defined once in `packages/studio-protocol/src/shares.ts` and
`pull-request-reads.ts`, which the desktop serves and the phone imports:

- `shares.list` (`shares`, `workspaces:read`): the pages the machine publishes
  on the tailnet.
- `pullRequests.detail` and `pullRequests.diff` (`pull-request-reads`,
  `workspaces:operate`): one pull request read in full, and one file's diff a
  page at a time, read afresh each time.

They replace the mobile-control wire: the `workspace.snapshot` and
`workspace.mobile_command` gateway tools, `mobileControlProtocolVersion` and
its window, and `packages/studio-protocol/src/mobile-control.ts` with its
command validator are gone. A phone from before this change is refused by the gateway
(`Unknown tool`) and says the desktop could not answer; a current phone meeting
an older desktop is told to update it, by the BuildDog handshake.

### The conversation contract package

`@builddog/conversation-protocol` is the portable package for the
conversation contract: the event layer, the command vocabulary, create
requests, the frames a chat's stream carries, the conversation capability names
and their validators, and pure tool-presentation helpers. The BuildDog protocol
carries it: its `conversation.*` methods take the package's commands, and a
followed chat streams the package's frames. Its `CONVERSATION_PROTOCOL_VERSION`
(1) rides in the BuildDog welcome's conversation hello answer
(`parseConversationHelloAnswer`), and moves only for a change a capability
cannot describe.

Until transport 3 (2026-11-14) the package also described a socket of its own
on the tailnet, the direct conversation lane (`/tailnet/v1/conversation`), with
routes beside it for pictures, uploads and the composer's reads, and a change
feed (`/tailnet/v1/events`). Every client moved to the BuildDog protocol (the
phone's chats, then a paired desktop's) and they are gone; each answers `426
client_update_required` (see "The support window"). A conversation capability
now says what a BuildDog's protocol serves for chats, on its welcome; the methods
and topics each one gates are in `packages/studio-protocol/src/followed.ts`
(`FOLLOWED_NEEDS` in `studio-rpc-server.ts` says which a BuildDog leaves out).

A member a listed chat or an event gained after `0.1.0` (a chat's `host`,
`pullRequests`, `localServers`, `backgroundWork`, `workingSince`, `highlight`,
`autoSettle`, `autoCompact`, a step's pictures, a message's `attachments` and
`files`) is optional: a client skips one it does not read, and reads its
absence as a BuildDog that does not send it. `environmentId` on the tailnet's
`identity` (2026-11-11) is the answering BuildDog's environment id, the
`welcome.environment.id` its BuildDog protocol gives, which a paired desktop and
the phone keep on the pairing; a value that cannot be an id (`isEnvironmentId`)
is read as none.

Chat links are data that outlives a build: they sit in transcripts, notes and
clipboards. Since 2026-11-12 a client writes
`sprintengine://chat/<environmentId>/<chatId>[?agent=<agentId>]`, one grammar in
`packages/studio-protocol/src/chat-link.ts` that the desktop and the phone both
read, with ids of `[A-Za-z0-9_-]{1,128}`, the environment id and chat address
alphabet (the package's test pins the two together). A link an older build
wrote, `sprintengine://chat/<chatId>`, is still read, as a chat in no named
environment, which the client looks for among every environment it lists: one
opens, several are named (the phone offers them), none is said. Nothing writes
that form any more. An older build reading a new link refuses it as a path it
does not know, and opens nothing.

Breaking frame changes require a new negotiated capability or a BuildDog
protocol version, not merely a package version change. Presentation-only fixes
use a package patch. Both ESM and CommonJS tarball consumers and Node16
declarations are checked by `npm run test:conversation-protocol:pack` as part
of `verify:app`.

The phone app imports this package from the repository's source, as the desktop
does, so the two build against the same files and nothing is copied or pinned.
What stays is the version skew between a phone and a desktop that update
separately: a wire change still follows the capability rules above, since an
installed phone keeps the contract it was built with. Publishing is a separate
release step.

### The BuildDog protocol

`@builddog/studio-protocol` is what BuildDog serves on its owner socket (a
Unix socket in `<userData>/run/`, or a named pipe on Windows) to the
applications on this machine a person has paired with it, and is the protocol
`@builddog/agent-sdk` speaks. The tailnet listener serves the same
protocol to a paired device at `/tailnet/v1/studio`: a WebSocket opened with a
ticket from `POST /tailnet/v1/ws-ticket` (good once, for thirty seconds, for
the device whose token bought it), whose `hello` presents that ticket. The
device's grant is its pairing's scopes as they stand at each request
(`conversation:operate` carries `conversation:create`, either `workspace`
scope carries `workspaces:read`); a removed pairing closes the connection. A
device paired with `machine:operate` (2026-12-08), which the standard pairing
carries and the read-only one does not, is the owner's own: its grant is an
owner's with every scope but `access:manage`, so it reaches what the
desktop's own window reaches there, terminals, files and settings included,
and is shown what an owner's browser tab is shown, unredacted. Its
connection also has the window's limits on requests (512 in flight, where
another client has 8 reads and 32 commands), because another desktop's window
draws the same interface over it. Every client has the same limit on streams,
512 (2026-12-08): a window follows every chat it shows, and a phone or a
read-only pairing with more than 32 chats to follow was refused. A device with
a shell is trusted as the owner. The pairing controls (`access:manage`) are
simply not offered to it, and the methods marked `window` or `shell` stay
with the desktop itself; neither is a boundary against a device that can
already run commands on the machine. A pairing that gains or loses it is sent
`bye resync_required` and reconnects as what it now is. Without it a device's
grant is never an owner's. No default grants it: an approval or an
offer that names no scopes, the one-click Grant in Settings and an OAuth
sign-in that asks for none each grant every family but this one. It is given
at a Standard pairing or by picking it by name, and a machine that is
already paired is given it, or has it taken back, on its own line in the
scopes that Settings shows for the machine. The one-click Grant keeps it on
a machine that holds it. An older BuildDog drops the name from the pairing
and serves the device on its other scopes. One device may hold at most 32
sockets at once, these and its tool streams at `/tailnet/v1/stream` counted together
(`MAX_SOCKETS_PER_DEVICE` in `tailnet-gateway-server.ts`): a paired desktop
holds one per window that reads this machine and its server one more, and a
window lets its socket go after five idle minutes. A 33rd socket of either
kind closes the device's oldest, which covers a client that leaks them or a
phone's half-open socket. A device holds at most 32 unspent tickets, and a
tool stream closes when 64 of its requests are waiting for an answer or 8 MiB
of answers wait for a client that is not reading. A device's requests share
one budget of 128 waiting or running, over its BuildDog sockets, tool
streams and MCP endpoint POSTs together (`MAX_DEVICE_OUTSTANDING_REQUESTS`);
past it a request is answered busy (`busy` on the BuildDog protocol, JSON-RPC
error `-32000` on a tool stream, the same with HTTP 429 on the MCP endpoint)
and not run. A tool's answer over 8 MiB (`MAX_DEVICE_ANSWER_BYTES`) is
replaced by a JSON-RPC error under its id. A tool stream that closes drops what it had
waiting and cancels the tool call it was running; that call, like a BuildDog
request still running when its socket closes, counts against the budget
until it has stopped. The socket carries no `Origin`, except a desktop window's,
which names its origin when it asks for the ticket and carries exactly that
one. A ticket answer from a BuildDog that serves the endpoint says so with
`studioPath`; a device that finds it missing is talking to an older BuildDog.
A paired device reaches only that desktop's own BuildDog: an SSH machine or a
WSL distribution the desktop holds is reached from that desktop alone. The
path that carried a device's socket on to such a machine
(`/tailnet/v1/environments/<environmentId>/studio`, 2026-11-13) was removed
on 2026-11-14: it is not found, and `ws-ticket` ignores an `environmentId`
and answers a ticket for this desktop's own path. It is a connection envelope — `hello` /
`welcome`, requests answered by id, subscriptions keyed by id — around the
conversation contract, which it depends on and re-exports rather than copies:
a stream's frames are the conversation lane's own server frames, and a
command's params are read by the lane's own validator. The phone's pinned
files are not touched by it.

`STUDIO_PROTOCOL_VERSION` is 1, with the same one-version window as the
integer wires above; `checkStudioProtocolVersion` refuses a peer outside it at
the handshake, naming both numbers, and the server answers that refusal as
`bye { code: 'unsupported_protocol_version' }`, or, to a client that asked to
be kept, with an `incompatible` frame and the update methods (below). Features are capabilities
(`conversations`, `conversation-create`, `local-pairing`, and the chat
surface's in `STUDIO_CHAT_CAPABILITIES`) advertised in the `welcome`, a BuildDog
leaving out any it does not serve; the conversation contract's own `protocolVersion` and capabilities
travel inside it, in `welcome.conversation`, unchanged. A client reads what a
chat may offer off the welcome alone (`negotiateChatCapabilities` in
`@builddog/client-runtime`): a control is offered where the BuildDog serves
the method behind it and the grant reaches that method, never by
`grant.owner`, and a chat on the client's own machine is read the same way as
any other. A new method or topic
is a capability, not a bump; so is a new server frame type (`push` was one),
since a client skips a frame type it does not know. Client tools are one such
capability within version 1: `client-tools` adds the `tools.*` methods and
stream, the server frames `call` and `cancel`, and the client frames `reply`
and `progress`. A BuildDog sends `call` only to a connection that offered a
toolset, and the SDK sends `reply` only to a BuildDog that advertised the
capability, so neither end is handed a frame type it does not know.
`welcome.bootId`, the run of the server, is an optional member with no
capability: a client meeting a server before it reads every reconnect as a
new boot, so it sends again only a mutation whose receipts are durable
(`receipts` in `STUDIO_METHODS`), refusing the others `unknown_outcome`; a
client before it ignores it and resends as it always did.
The chat surface's first capabilities name what a client may ask of it
beside the conversation contract: `conversation-folders`, a chat addressed by
its folder as well as its workspace (`key.workspaceRoot`, which only an owner
names); `conversation-sessions`, a chat's live session driven by its id
(`session.*`) and the pieces a message's pictures and files go up in first
(`uploads.*`); `conversation-files`, a sent picture read back
(`conversation.attachment`) and a proposed plan opened as a file
(`conversation.planDocument`); `conversation-checkpoints`, a turn's files
reverted from its checkpoint, or a chat taken back to an earlier message
(`conversation.revert`, `conversation.rewind`); `conversation-commands`, the
`/` list a chat's CLI reports for a folder (`conversation.commands`, a method
and a stream); and `providers`, the conversation providers, their models and
whether each has its key (`providers.*`). A BuildDog advertises them only with
its chat surface (`STUDIO_CHAT_CAPABILITIES`), and a client asks for none its
BuildDog leaves out.
`workspaces` is what a client reads before it starts a chat:
`workspaces.list`, `cliRuntimes.list`, `workspaces.checkout` and
`workspaces.extensions`, which read the same core methods as the gateway
tools of the same purpose (`workspace.list`, `cli.runtime.list`,
`workspace.checkout`, `workspace.extensions`), so the two read one thing,
and every BuildDog's agents get those tools from its own gateway; it is served
beside the conversation contract, not only with the chat surface. Every BuildDog answers
all four from its own records and its own machine, an SSH machine's and a WSL
distribution's included: `workspaces.list` is the chats it holds,
`cliRuntimes.list` the CLIs it runs, and `workspaces.checkout` and
`workspaces.extensions` read the project's folder where it is.
`workspaces.extensions` also takes an optional `agentId` (2026-12-04): with
it, the BuildDog reads where that chat runs, its worktree when it runs in one
apart from the workspace's folder, since the chat's CLI reports its MCP
servers under the folder it runs in. A BuildDog from before it drops the
member, as every method drops one it does not define, and answers for the
project's folder, so no capability marks it. A desktop keeps no copy of
another environment's chat since data format 10; one still in an
SSH machine's folder is left out of the list, and the two project reads
refuse it as `not_found`. `conversation.create`
takes New chat's own options beside the contract's request (`newChat`,
`worktree`, `worktreeName`, `inWorktree`, `effort`, and `noProject` in place of
`workspaceId`), held to the same rules the gateway's tool holds them to; a
BuildDog from before them refuses them as `invalid_params`.
`chat-rows` (2026-11-28) widens `workspaces.list`'s rows with what a chat's
row draws: `createdAt`, `recencyAt`, `lastUserMessageAt`, `lastTurnEndedAt`,
`lastVisitedAt`, `visitRewoundAt`, `scheduledAgentId`, `snoozedUntil` (only a
snooze still ahead), `highlight`, `autoSettle` and `worktree` (`branch`,
`projectFolder`), each left out when there is nothing true to say. A client
lists a machine's chats from these rows alone, a chat no session holds
included. Additive: a BuildDog from before it does not list the capability, and
a client takes those facts from its listed chats (`conversation.list`) as
before.
`conversation-handoff` (2026-10-21) adds the owner-only
`conversation.handoff`, a chat handed off to a fresh session instead of
compacted, answered with the path of the file its messages were saved to.
`files-write` adds the owner-only `files.*` by root, which the canvas uses
over a BuildDog's boards. The `store` root kind (2026-10-16), the project's
store in the person's home where a BuildDog keeps the captures, recordings and
transcripts older builds kept in `<project>/.sprintengine/`, is additive under
it with no capability of its own: `files.roots` answers `store: true` where it
is served, a BuildDog built before it leaves the member out and refuses the kind
as `invalid_params`, and a client asks for it only where it is listed. An old
client's read of `.sprintengine/…` under the `workspace` root that the folder
no longer has is answered from the store, so a path it learned from an older
BuildDog still finds its file. `pull-requests` adds the owner-only `pullRequests.*`
methods and stream, and `pull-request-tool-calls` the one method a client that
runs its own agents forwards their tool calls with, `pullRequests.noteToolCall`,
and `pull-request-link` `pullRequests.link`, which records a pull request an
owner opened for a conversation (refused as `claimed` when another
conversation opened it first). `pull-request-watch` (2026-10-11) adds
`pullRequests.unwatch`, an owner stopping an agent's watch on one of its pull
requests, and says a listed pull request may carry `watch` (what a watched one
waits on, an optional member): a client that does not read it shows the pull
request as before, and a client offers Stop watching only to a BuildDog that
advertises the capability. A `waitingOn` word a client does not know reads as
plain watching. `pull-request-create` (2026-11-13) adds a chat's Create PR on
the BuildDog that holds the chat, each step an owner's with its reason:
`pullRequests.createState` (`conversation`; the checkout's readiness, `gitRoot`
null, `state` null where the chat has no checkout there),
`pullRequests.draft` and `.draftCancel` (`conversation`, the client's
`draftId`; drafted with that BuildDog's own text generation settings,
`text_generation_off` said as it is), `pullRequests.push` and
`pullRequests.create` (`conversation`, `commandId`, an optional `pin`; each
answered once per command id, and a created pull request recorded as the
chat's there, `recorded` saying whether that landed). The desktop's window
asks them only of a BuildDog that advertises the capability; a BuildDog from
before answers no state, and the button stays hidden. `local-servers` adds the owner-only
`localServers.*` methods and stream: the local servers a BuildDog's agents
linked, as the BuildDog checks them, and running one's command again, stopping
that run, or forgetting the link (`run` and `stop` refused as `conflict` when
it is already running, or when the BuildDog did not start the run).
`local-server-share` (2026-12-06) adds `localServers.share`, the one local
servers method that is not an owner's: on `conversation:operate`, a paired
device's included, it publishes a server that a chat linked, and that listens
on that machine's loopback only, on the tailnet through Tailscale Serve, and
answers its https link (a port already shared answers its link and is not
shared again). It names the server by its chat and id, never by a port, and
`tailnet.share` stays with BuildDog's own desktop windows. A window viewing a
chat on a machine without it says, in the menu, that the server opens only
there until that machine's BuildDog is updated. `session-files`
adds `files` to `session.send`, a message's files attached by path: a BuildDog
without it reads `session.send` with a validator that keeps only the members
it knows, so it would drop the files without a word and send the words as if
nothing were attached — which is why a client sends `files` only to a BuildDog
that advertises it, and the desktop's own window refuses such a send in words
otherwise. `session-file-uploads` adds `fileUploadIds` to `session.send`:
files sent up from the client's disk first (`uploads.*`, `purpose:
'attachment'`), kept by BuildDog and attached by their path there. A client
whose files are not on that BuildDog's disk (the desktop driving an SSH
machine's chat) sends files only this way, and refuses the send in words to a
BuildDog without it. `session.send` also takes `composedAt` and `confirmedStale`, the
conversation contract's request as every transport carries it, with no
capability of their own: a BuildDog from before reads the send without them and
sends it as it always did, as a desktop does that never asks about a message
written long ago; and it refuses `queue`, which no client sends it. `session-controls`, `session-terminal-handoff`,
`conversation-history`, `approval-rules` and `provider-settings` (2026-11-12)
add, owners only for now, the rest of what the window's conversation IPC did
(that IPC is gone; the window reaches its chats only this way):
`session.list`, `session.stop`, `session.suspend`, `session.mcpServerAction`,
`session.stopSubagent`, `session.messageSubagent`, `session.askSideQuestion`,
`session.cancelSideQuestion`, `session.contextBreakdown` and the
`conversation.events` stream (every chat's lifecycle, each event without its
payload); `session.terminalHandoff`, advertised only by a BuildDog that opens
terminals; `conversation.threads`, `conversation.search` (every hit at once,
no partial batches) and `conversation.cancelSearch`;
`conversation.approvalRules` and `conversation.revokeApprovalRule`; and
`providers.signIn`, `providers.setSecret` and `providers.clearSecret`. A
client calls each only on a BuildDog that advertises its capability.
`conversation-export` (2026-11-13) adds `conversation.exportPage` (`key`,
`exportId`, `offset`; `conversation:read`): a chat's whole export, read where
the chat is kept (what its record says of it, its transcript and the pictures
its messages attached) and answered in pages of about 4 MB, the events and
then the pictures, `nextOffset` null on the last. The first page reads the
chat and holds it for that client and export id for five minutes from its
last page; a later page of one no longer held is `not_found`. The desktop's
window reads a chat this way and hands it to its shell to write
(`chat-export:save`); a BuildDog from before does not advertise the capability,
and a window does not ask it. What a
follower of one chat reads and does beside its stream, by the chat's key, as
the tailnet lane served it (2026-11-12, `followed.ts`): the per-chat push
topics `conversation.queued`, `.scheduled`, `.usageLimits`, `.subagents` and
`.changes`, each the lane's own frame of that kind, and the methods
`conversation.askSideQuestion`, `.cancelSideQuestion`, `.contextBreakdown`,
`.searchFiles`, `.listCommands`, `.settle`, `.visit`, `.changesDiff` and
`.changedFile`, each under the `conversations` capability and offered by the
conversation capability the lane names it by, which the welcome's
`conversation.capabilities` lists. They are additive: an older BuildDog answers
`unknown_method` and `unknown_topic`, and lists none of those conversation
capabilities. `modules`
adds the `module.events` and `module.notifications` streams, what a BuildDog's
modules say to clients, under the `modules:read` scope a grant holds
explicitly (a pairing made before it never gains it); a module event's payload
is JSON. It also adds `module.read` and `module.operate`, a module's declared
methods (host API 2), under `modules:read` and the new `modules:operate`
(which carries it); an operate is a mutation with a `commandId`, and a
module's answer, its own refusals included, is the result. A BuildDog without a module kernel leaves the capability out, and a
client subscribes only where it is advertised. Explicit grants
(2026-11-12) replace "owners only" on everything above and on the chat
surface, the conversation commands, `files.*` by root, `tools.grant*` and
`pullRequests.list/refresh/unwatch`: each reaches a client by its scope.
`session.terminalHandoff`, `providers.signIn` and the three `pullRequests`
reports of BuildDog's own agents stay an owner's, each with its reason in the
method table. A paired device's reach (2026-11-12) is pinned whole by
`tailnet-device-reach.test.ts`: `localServers.*` and its stream (they start
and stop programs on the BuildDog's machine) and `textGeneration.chatTitle` and
`commitMessage.*` (a CLI run outside any chat) are an owner's;
`tools.catalog` and `tools.grants` need `tools:offer`, and `tools.grant` also
`settings:write`, none of which a device holds. `settings:write` is a new scope, so an older BuildDog
drops it from a grant it does not know, and keeps its owner-only rule on the
methods that need it. A client asks `studioGrantAllows`, never `grant.owner`.
`access:manage` (2026-12-08) is the scope of everything that decides who else
reaches a BuildDog: `tailnet.*`, `mesh.*`, `webDevices.*`, `mcpHttp.*`,
`localApps.*` and `gateway.status`, with their streams, which needed
`settings:write` before. Each is still an owner's, and the ones that let
someone in are still the desktop's own windows' (`window`). An owner's
credential on the machine holds it, and so does an owner's browser that
paired on the machine's loopback, which is the owner sitting at the machine:
a server with no desktop window still manages its browsers and devices from a
local tab. An owner's browser that paired over the tailnet does not hold it,
and neither does an owner's paired device: the pairing controls are simply
not offered to them. Which of the two a browser is comes from how its session
paired (`route`, recorded since the listener first shipped); a stored session
that does not record it is read as paired over the tailnet. A pairing is
on loopback only when its request names a loopback address and carries none
of the headers that Tailscale Serve sets on what it forwards
(`X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `Forwarded` and
its `Tailscale-*` identity headers). Serve replaces whatever a client sent
under those names, so a request from the tailnet cannot arrive without them,
and a local program that sends them only pairs as the tailnet. An owner's
browser takes its scopes from the build it talks to, not from the list saved
when it paired, so a scope added later reaches it at once. An older BuildDog
drops the name and keeps `settings:write` on those methods.
`terminals` (2026-11-12) adds the terminals on the BuildDog's machine:
`terminal.list`, `terminal.status`, `terminal.open`, `terminal.resume`,
`terminal.write`, `terminal.ack`, `terminal.resize`, `terminal.setVisible`,
`terminal.suspend`, `terminal.close`, `terminal.setReapExempt`, and the
owner-only `terminal.takeUndeliveredPrompts` and `terminal.configure`; and the
streams `terminal.output` (one session's `replay`, `data`, `exit` and
`error`, for the pane that opened or showed it), `terminal.sessions` (deltas;
ask `terminal.list` after subscribing) and the owner-only
`terminal.promptUndelivered`. Every one is an owner's: the app's own windows,
an owner's browser tab and the owner's credential reach them, and no paired
device or local app does. Since 2026-12-07 a browser is offered `terminals` and
`session-terminal-handoff` whenever its BuildDog serves them; before that an
owner's tab was refused them. The scopes `terminal:read` and
`terminal:operate` that first held them are gone; a stored grant that names
them has the names dropped as unknown. `terminal.open`, `terminal.resume`
and `terminal.close` are commands (`commandId`, no read timeout); a
`terminal.write` carries its pane's `writer` and a `seq`, so one sent again
after a reconnect is dropped, and at most `STUDIO_TERMINAL_MAX_WRITE_UNITS`
units, a longer paste going in numbered pieces. An owner's connection other than
the app's own window is never sent a session's `lastPrompt` or its launch
record's MCP settings. The
desktop's own window reaches its terminals only this way: the window IPC for
them is gone. A hello's `client.kind` and `client.instanceId` are
optional hints a BuildDog that does not know them ignores.
`agent-runtimes` and `agent-settings` (2026-11-12) add the agent CLIs and the
launch settings. `agent-runtimes` is `cliRuntimes.detect`, `.installMethods`,
`.install`, `.update` and `.updateAll` with the streams `cliRuntimes.output`
(one CLI on one machine) and `cliRuntimes.updateAllProgress`, and
`cliVersions.advisories` and `.setEnabled` with `cliVersions.changed`. Every
BuildDog advertises it: the desktop in process or in a process of its own, and a
server on a WSL or SSH machine, about the CLIs on that machine. The first builds
with it advertised it only in process, and a window that meets one says the
BuildDog is older. `agent-settings` is
`cliModels.discover` with `cliModels.changed`, `launchSettings.get`,
`.update` and `.migrate` with `launchSettings.changed`, which are an owner's,
`textGeneration.setSettings` and `.chatTitle`, and `commitMessage.draft` and
`.cancel`. Installing or updating a CLI is `environment:maintain`; reading what
can run is `providers:read`; a title or a commit message is
`conversation:operate`. A client that is not an owner never names a CLI's
`command` (in `cliRuntimes` or `runtime`), and names a commit message's
checkout only inside the folders the BuildDog knows. The desktop's own windows,
Settings included, reach all of them only this way: their window IPC is gone.
Dog's settings (`AgentLaunchSettings.dog`) lost the member `mergePullRequests`
on 2026-12-11, since Dog has no merge switch. No version moved: a BuildDog
drops the member from a patch that an older window sends and from settings
that an older build stored, and an older window that reads settings without it
shows its own default, off. An older BuildDog keeps the value that it stored
until it is updated.
Dog's own chat is marked in `workspaces.list` (`StudioWorkspace.dog`, capability
`dog-mark`, 2026-12-11). He is not one of the conversations and has no project,
so a client leaves a marked chat out of every list of chats and projects that a
person sees, opens it with `dog.chat`, and draws it as his thread. The mark is
additive. A BuildDog that serves `dog` and not `dog-mark` cannot say which chat
is his, so a client there knows his thread by the folder that it runs in
(`.builddog/dog`), as every client did before the mark, and lists the chat as
the ordinary chat that the BuildDog says it is, until that machine is updated.
That is the only use of the folder to recognise him. An older client reads the
list without the mark and lists his chat as before. Whatever the peer, no
client offers his working directory as a project, and a BuildDog that serves
`dog-mark` refuses a new chat in it (`invalid_arguments`) and a chat moved to
it.
The phone opens Dog with the same `dog.chat` and reads whether he is on with
`launchSettings.get`, both an owner's, so it needs nothing new on the wire. It
shows his button only for a BuildDog that serves `dog` and `agent-settings` and
whose welcome grants this pairing both methods, so a BuildDog from before Dog,
and a guest device, show none. With a BuildDog that serves `dog` and not
`dog-mark`, the phone lists his chat as an ordinary chat as well, and the button
opens the same chat.
An update's answer (`cliRuntimes.update`) carries optional members since
2026-11-29: `outcome` (`updated`, `up_to_date`, `unchanged`, `manual`,
`failed`), the `command` that ran, the `manualCommand` to run by hand, and
`previousVersion` and `latestVersion`. An advisory's `updateCommand` may say
`manual: true`, and its `kind` may name `pnpm`, `bun`, `yarn`, `volta`, `mise`
or `manual`. All additive: a client that does not read them shows `ok` and
`error` as before, and a BuildDog built before them leaves them out, which a
client reads as the answer it always got.
A discovery answer (`cliModels.discover`, `cliModels.changed`) carries an
optional `manifest` since 2026-11-29: the BuildDog's model manifest, the
newest copy it holds, by `updatedAt`. A push may carry it with no entries,
when a newer copy arrived between passes. A client keeps the newer of what it
holds and what it is sent; one that does not read it merges what it shipped
with, and a BuildDog built before it leaves it out. A picker's catalog for a
paired device (`cliRuntimes.list`) names a manifest model's `origin` as
`discovered`, the value an older phone draws.
A failure carries an optional `failure` since 2026-11-29: `turn_failed`'s
payload, and an install's or update's answer (`cliRuntimes.install`,
`.update`). It is `{ kind, retryable, resetAt?, path?, cli? }`, the kind
from a closed list that only grows (`AGENT_FAILURE_KINDS` in
`@builddog/conversation-protocol`); a reader reads a kind it does not
know as `unknown`. `message` (and an answer's `error`) stays the raw words.
An event or answer from before it has none, and a reader reads its words
with the patterns it always used (`presentAgentFailure` in
`@builddog/conversation-timeline` does both, for every client). The
phone's failed-turn row carries the presented `failure` beside its text.
`agent-setup` (2026-11-12) adds what a BuildDog's agents are set up with beyond
their CLIs: `knowledge.resolveRoot` (where a project's knowledge folder is,
the one a launch points its agent at), `mcp.sync`,
`agentConfig.detect` and `.adopt`, and `builtinSkills.list` and `.status`. A
workspace is named by its folder (`workspaceFolder`), held to the folders the
BuildDog knows for any client that is not an owner (one it writes into to the
folders such a client may change, never the BuildDog's own stores), and one on
an SSH machine is refused in words for now.
Removed (2026-12-06): `areaSkills.get`, `areaSkills.setEnabled`,
`areaSkills.dismiss` and the `areaSkills.changed` stream, with the area skills
they switched. BuildDog no longer ships those skills, so there is nothing to
choose. The capability stays, because `agent-setup` still carries the other
methods. A BuildDog from now on answers the methods `unknown_method` and a
subscription to the stream `unknown_topic`, and the connection carries on. An
older window or phone that asks only loses its list of switches; the skills
are gone from that machine whatever it was told.
`knowledge-base` (2026-12-03) adds `knowledgeBase.get`, `.set` and
`.repositories`: a project's knowledge base on that BuildDog's machine, read on
`workspaces:read` and set on `workspaces:operate`, a folder picked held to the
folders the BuildDog knows for a client that is not an owner. The launch
settings' `projectKnowledgeRoots` values grew from a relative folder (a
string, still read and still written by an older window) to a
`KnowledgeBaseSetting` object. A build before it drops an object value when it
reads the settings, so its terminal launches and its Settings see no knowledge
base rather than a wrong one; a client that sees no `knowledge-base` on a
machine says in words that the machine needs an update, and offers no kind.
A step's `tool_started` may carry `knowledge` (2026-12-04): the machine that
runs the chat marks a read inside its knowledge folder, or a call to its
knowledge MCP server, so every view draws it as the knowledge base's. It needs
no capability. A view built before it draws the step as any other, and a chat
on a machine built before it carries no mark, so its steps read as they did.
`new-chat-memory` (2026-12-04) adds `newChatMemory.get` and `.set`: where a
project's New chat last left its Worktree switch on that BuildDog's machine,
read on `workspaces:read` and set on `workspaces:operate`, the folder held to
the ones the BuildDog knows for a client that is not an owner. It is kept in
the launch settings as `projectNewChatWorktree`. A build before it drops that
field when it reads the settings, so its own new chats open the switch on, as
they always did; a client that sees no `new-chat-memory` on a machine opens
the switch on there and remembers nothing, with nothing to say about it.
A machine's mark in the launch settings (`machineMarks`) carries an optional
`name` (2026-12-08): what the owner calls the machine in place of its host
name. Since 2026-12-14 the owner's desktops keep their marks the same
(`machine-marks-sync`, below), and a desktop tells a paired phone its own name
in its identity's `machine` (`{ kind, color, name? }`). A phone that has no
`name` keeps the name that it gave the desktop itself, and a desktop that
sends none leaves it so. A build before it drops the member when it reads the
settings, so a mark that holds only a name reads there as no mark and the
machine goes by its own name, as it always did. The label that a listed chat's
`host` carries is the chosen name where there is one, so a phone or a paired
desktop of any build draws it with nothing new to read.
`mcp.sync` and `agentConfig.adopt` are an owner's: they write what the agent
CLIs run. Every BuildDog advertises
`agent-setup` too, about its own machine; the first builds with it did so only
in process. `agent-skills` (2026-11-12) adds the skills and cards a
BuildDog's agents are given: `skillSources.*` with `skillSources.updated`,
`skills.*`, `skillPlugins.*`, `workspaceSkills.list`, `installedSkills.*`,
`agentCapabilities.resolve`, `agentSkills.attach` and `cards.run`. It carried
the design system methods too until the built-in Design became an extension
(2026-12-11), and a BuildDog from then on answers them `unknown_method`. Every folder a client that is not an owner names, by its
path or by an id that stands for it (a workspace, a local source, a card's
workspace), is held to the folders the BuildDog knows, on the path it resolves
to (where a skill or plugin is written, to the ones such a client may change:
never the BuildDog's own stores), and the source list and an update check,
asked or pushed, show such a client only those. A plugin's install and
uninstall and a
card's Go are an owner's. A BuildDog without the desktop's shell beside it (on a
WSL or SSH machine) answers an installed skill's removal to the Trash in
words. The `install.module` card verb is gone with extension.json:
extensions install from a folder, so a card naming it is refused as a verb
this build does not implement. A window that meets a BuildDog without
`agent-skills` says the BuildDog is older. The desktop's own windows reach all
of them only this way: their window IPC is gone.
`environment-readiness` (2026-11-12) adds `environment.readiness`, under
`providers:read`: what the BuildDog's machine has and lacks for the work it
runs on its own (its CLIs, installed and signed in where it can tell, `gh`, MCP
servers, extensions) and each schedule or pull request watch waiting on
something it lacks, with the reason in words. A fact the machine cannot tell
is `null`, and nothing waits on one. A pull request's `watch` gains an
optional `waiting` (the words) while a read fails for want of `gh` there; an
older client reads past it. Additive: an older BuildDog answers `unknown_method`
and leaves the capability out.
`window-tickets` (2026-11-13) adds `environment.windowTicket` (`{ windowKey, origin }`
→ `{ token, path }`): a ticket for one connection of a window of the desktop that
holds this BuildDog, minted by its window listener (good once, for thirty seconds,
from that origin, to `Host: 127.0.0.1`). It is the first method held to the
desktop's own shell connection (`shell` in the table, beside `owner`): an
owner's web tab and a paired app are refused `owner_required`, and no device
reaches it. Served by a WSL distribution's or an SSH machine's BuildDog, which a
desktop reaches over its front door. `environment.revokeWindow` (`{ windowKey }`, also
the shell's) ends a window document's connections there and voids its unspent
tickets when the document goes; the desktop names each document afresh.
`device-tickets` (`environment.deviceTicket`, the window listener's `/device` path) and
`relayed-environments` (`environment.relayed`, the `relay:<pairing>.<environmentId>`
route kind), both of 2026-11-13, were removed on 2026-11-14: a paired device no longer
reaches an SSH machine or a WSL distribution through the desktop that holds it. A
BuildDog no longer advertises either capability and answers both methods
`unknown_method`; a client that checks the capability first, as every one did, lists
no such machine. `parseEnvironmentRoute` reads a `relay:` string as no route.
`container-chat-list` and `device-tickets` (2026-12-10) bring back the two for a chat's
own container alone. `containerChats.list` (`{}` → `{ chats }`, `conversation:read`) lists
the chat containers that the desktop made and their chats. `environment.deviceTicket`
(`{ deviceId, name, scopes, owner?, environmentId }` → `{ token, path }`, the shell's) is served by
the server in such a container. A device asks `ws-ticket` with `environmentId` and opens
`/tailnet/v1/environments/<id>/studio`, and the desktop carries the socket to that server,
which admits it as `carried:<deviceId>` with the grant that the device holds on that
desktop: its scopes, held to `STUDIO_CARRIED_DEVICE_SCOPES` (every scope but
`access:manage`), and an owner's only with `owner: true`, which the desktop sends for a
device that is the owner's own there. A server from the same day before `owner` was added
ignores it and refuses the wider scopes; a desktop installs its own server in the
container before it asks, so the two match. An id that is not one of that desktop's chat containers is
refused `404`. Since 2026-12-13 a container made by hand on that desktop is carried too, for the
owner's own device alone (`owner: true`), and a device learns its id from the shared list of
places rather than from `containerChats.list`, which still lists chat containers only. A stopped
one made by hand is refused `503` and not started; any other device is refused `404` for it. A desktop before it leaves the capability out, so a client lists no such
container. One that ignores `environmentId` answers with its own `studioPath`, which a
client refuses as outdated. `parseEnvironmentRoute` reads `relay:` routes again.
`environment-work` (2026-11-13) adds `environment.work` (`{}` → `{ working, schedules,
watches, messages, resumes }`, the shell's): whether a chat works on this BuildDog and what it
does on its own, which a desktop asks over its owner connection to a WSL distribution's
server before stopping it for being idle and for its quit question. It replaced the backend
wire's `backend.machine`, which went with `BACKEND_WIRE_VERSION` 9. A server without it is
read as having nothing to say. Served by a WSL distribution's or an SSH machine's BuildDog.
`environment-launch-tokens` (2026-11-14) adds `environment.launchTokens`
(`{ tokens: [{ digest, identity | null }], replace? }` → `{ held }`, the shell's): the SHA-256
of each launch token the desktop issued to a WSL terminal agent, with the workspace and agent
it proves, or `null` once revoked. The gateway of that distribution's BuildDog then takes the
agent's identity from the token its MCP bridge presents, and ends every connection a token
proved once it is revoked. `replace` drops every token the desktop told before and did not
name again (a reconnect); tokens that BuildDog issued to its own chats are not the desktop's to
drop. The token itself never crosses. Served by a WSL distribution's
BuildDog only; a desktop whose distribution lacks it launches terminal agents whose bridges
prove nothing there.
`environment-terminal-host` (2026-11-14) adds `environment.launchFiles` (`{ write?: [{ path,
b64 }], remove?: [name] }` → `{ paths }`) and `environment.terminalProcesses` (`{ op:
'snapshot', keys }` → `{ verdicts }`, `{ op: 'kill', cliSessionId, key }` → `{ killed }`,
`{ op: 'endAll' }` → `{ killed }`), both the shell's: a WSL terminal's startup files written
into a private launch directory inside the distribution, and the processes its sessions
leave read and ended there. `environment.pluginCopy` (`{ enabledSkills: [id] }` →
`{ pluginDirs, skillPluginDirs, statusLineScriptPath }`, the shell's) builds the app's Claude
plugin copy a WSL terminal's agent loads from that BuildDog's own resources, under its data
directory, and says where it is (all empty when its build shipped no plugin). Served by a WSL
distribution's BuildDog only. Since 2026-12-06 the copy carries no skills and a BuildDog reads
nothing from `enabledSkills`, which is optional. A desktop still sends it empty, because an
older distribution's BuildDog refuses an ask without it. The envelope's `wsl`
gained `profile`, and the `ready` frame's `frontDoor` gained `sessionDir` and `pidDir`
(private to the desktop and the server it starts, one build).
`environment-machine` (2026-11-14) adds `environment.git` (`{ cwd, args, timeoutMs, env?,
stdinB64? }` → `{ code, stdout, stderr, timedOut, spawnFailed?, truncated? }`) and
`environment.home` (`{}` → `{ home, env }`), both the shell's: git in a folder of a WSL
distribution, and its home and config-home variables, asked of its own BuildDog by the desktop
that holds it. Served by a WSL distribution's BuildDog only. The desktop also follows a git
directory there with the owner's `files.watchPath` (`includeIgnored`).
The same capability also offers `environment.detectClis` (`{ requests: [{ binary, versionArgs? }],
force? }` → `{ results }`, each found with what its version printed, not found, or an error) and
`environment.run` (`{ argv, cwd?, timeoutMs, env? }` → the run's outcome), both the shell's, and
the owner topic `environment.cliPathsChanged` (payload `{}`: a CLI may have come or gone on the
distribution's PATH), which the desktop follows on its owner connection (2026-11-14).
The welcome's `environment` gained an optional `driveMountRoot` (2026-11-13): a
WSL distribution's BuildDog says where it mounts the Windows drives (`/mnt/` unless
its wsl.conf says otherwise, null when it mounts none), so a client on Windows
spells a drive path for it (`C:\code` is `/mnt/c/code` there). Additive: a
client that does not read it takes the default root, and a BuildDog before it
leaves it out.
`environment-adopt` (2026-11-13) adds `environment.adopt` (`{ commandId, migrationId,
records: [{ kind, id, digest, body }] }` → `{ held, conflicts }`, the shell's): the records a
desktop kept for a machine's chats, kept by that machine's BuildDog from then on. The kinds are
`workspace`, `schedule`, `scheduled-message`, `usage-limit-resume` and `pull-request`, each
going into its own store through that store's own way in. `digest` is the sha-256 of the body
as canonical JSON (keys sorted, no spaces). It is safe to repeat: a ledger in the
machine's database (`adoptions`, a row per record) says what was kept under which digest. A record kept
under the same digest is held again and nothing is written; one already here under another,
or by another way in, is left as it is and reported in `conflicts`. The answer comes once the
stores and the ledger are written. What a hand-over is about to keep goes in the ledger first,
as pending, so one repeated after a crash between a store's write and the ledger's is held,
not reported as already here. A held message that carries pictures or files is reported,
not kept: those are not handed over yet. Served by a WSL distribution's or an SSH machine's
BuildDog, which a desktop reaches over its front door.
On 2026-11-13 the same capability gained two kinds, after `workspace`: `chat` (a chat the
desktop ran itself in that machine's folders, a WSL distribution's through `wsl.exe`:
`{ workspaceId, agentId, workspaceRoot, files }`, each file `{ place, path, sha256, bytes,
parts }`, written where that BuildDog's runtime reads it, a file already there with other bytes
kept as it is and reported) and `approval-rule` (a saved approval, kept as given). A chat's
files go in parts of at most 4 MB (`MAX_ADOPTED_PART_BYTES`): a call may name no records when
it stages parts, which are kept under `environment-adoptions/parts/<migrationId>/` for the
records that follow. No capability was added: only a WSL distribution is handed chats, and its
BuildDog is always the desktop's own build.
On 2026-11-14 the answer gained an optional `refused` (`[{ kind, id, reason }]`): records the
machine did not take (a picture that did not arrive whole, a workspace not there yet, a digest
that does not match), apart from `conflicts`, which now holds only what the machine keeps its
own copy of (already there by its id, a chat's file with other bytes, a pull request another
chat opened). The desktop keeps a refused record planned and sends it again on the next
connect, and tells the person; a conflict is done with. A BuildDog before it says both as
`conflicts`, and its desktop treats them as before. A carried picture or file larger than one
upload goes ahead in parts, as a chat's do, and its entry names them (`parts`, in order); a
call stages at most `MAX_ADOPTED_FILES` files, and a hand-over carrying more goes in more calls.
No capability was added.
Removed (2026-12-02): `environment-adopt` and `environment.adopt`. No desktop hands its
records to a machine any more, so no BuildDog takes them. A BuildDog from now on leaves the
capability out of its welcome and answers the method `unknown_method` (no such method). An older
desktop asks for the capability before it hands anything over, so it finds none and keeps what
it planned; one that calls the method anyway is answered `unknown_method`, and its records stay
on that desktop. Nothing is lost on the machine: it never had them.
`provider-sign-in-flow` (2026-11-13) adds `providers.signInStart`, `.signInPaste`,
`.signInWait` and `.signInCancel`, each under a `commandId`: a CLI's own login on
that machine with no terminal (decision R34), named by provider, never by a
command line. They are an owner's (`settings:write`), and no device reaches them.
Served where the desktop holds the machine's BuildDog over its front door. They
replace the backend wire's `backend.sign-in`. Additive: an older BuildDog answers
`unknown_method` and leaves both capabilities out. Since 2026-11-15
`providerId` may also name a CLI by its own id (`grok`, `muse`, …) or
`github` (the GitHub CLI's login, for a container's git and pull requests);
no capability marks it. An older BuildDog answers those in words ("This chat
has no CLI to sign in"), and a container's BuildDog is always the desktop's
own build.
Since 2026-12-14 a chat whose agent is not signed in asks the server that
runs it for the agent's sign-in through these methods, from a desktop window,
a paired desktop's window or the phone. The owner's own paired devices reach
them, as they reach every owner's method. `providers.signInStart` may name the
chat (`workspaceId` and `agentId`), and the server then signs in to the config
folder of the setup that the chat started in. No capability marks the two
names. An older BuildDog drops them, as its check of the params keeps only
what it knows, and signs in to the folder of the machine's setup now, which
is the same folder for every chat that started after the last change of
setup. A client offers the sign-in only where `provider-sign-in-flow` is
served and the chat's CLI has a sign-in with no terminal. Otherwise it keeps
the older ways: a terminal on the desktop, or the command to run, in words.
A failed `session.start` may carry `failure` beside its message, as a failed
turn does, so that a chat whose agent is not signed in offers its sign-in
before its first turn. An older client ignores it.
`chat-stores` (2026-11-12) is what a BuildDog keeps beside its chats, for every
chat at once: `usageLimits.get` with `usageLimits.changed`,
`usageLimitResumes.get`, `.update` (one chat's notice) and `.setAuto` (the
setting) with `usageLimitResumes.changed`, `usage.report`, `usage.rows` (a machine's own
rows for a paired desktop's dashboard, `workspaces:read`), and
`conversationImport.scan` and `.import`. Each stream pushes its store whole and replays nothing: a client
reads the state when it subscribes and again when its connection returns. The
limits are `providers:read`; reading the resumes is `conversation:read`,
changing them `conversation:operate`, and the
resume setting `settings:write`. The usage report and the import are an
owner's (they read the agents' own logs and session files on the machine).
`schedules` (2026-11-12) is a BuildDog's scheduled agents, which every server
runs in its own store: `schedules.list` and the `schedules.changed` stream
(the list whole, nothing replayed) on `workspaces:read`, and
`schedules.create`, `.update`, `.pause`, `.resume`, `.runNow` and `.delete` on
`workspaces:operate`, a new scope that carries `workspaces:read` and that a
paired device holds with its `workspace:operate` pairing. Each change carries
a `commandId` and is answered from its receipt on a retry. A row is the
schedule's record with `nextRunAt`, `waiting` (why the machine cannot run it
now, in words) and `scheduleWords`; a create takes `once` as epoch ms. The
phone and a paired desktop reach a machine's schedules only this way: the
`scheduled-agents` and `scheduled-agents-edit` tailnet capabilities, and the
devices' use of the `schedule.*` gateway tools, are gone (agents keep the
tools, which follow the same rules).
`schedules.markSeen`, `.pauseAll` (`until`, or null for until resumed) and
`.resumeAll` (2026-11-13) join them on `workspaces:operate`: a failed run looked
at, and every schedule paused or resumed at once. A draft may name, in place of
`workspaceId`, a folder (`workspaceRoot`) and its machine on that computer
(`hostId`, `local` or `wsl:<distro>`), which only an owner may; and its `skills`
and `mcpServers` may carry `{ id, name }`, the name kept for the editor's chips.
The desktop's own windows reach their machine's schedules only this way: the
13 `scheduled-agents:*` IPC channels are gone. Additive for a client: an older
BuildDog answers the new methods `unknown_method`.
`chat-lifecycle` (2026-11-13) is a chat's record beyond its rest, by the
chat's `workspaceId`: `conversation.markUnread`, `.snooze` (`until`, or null
to wake), `.highlight` (`starred`, `color`), `.setAutoSettle`,
`.setAutoCompact`, `.rename` and `.delete` on `conversation:operate`, each
with a `commandId` and answered once per id; `conversation.deletePlan` and
`conversation.searchChats` (`{ query }`, 2 to 200 characters, the machine's
palette search) on `conversation:read`. A chat at work, a settled chat
snoozed, a chat with nothing finished marked unread and a delete the plan
refuses are `conflict`; a chat the BuildDog has no record of is `not_found`.
`conversation.revokeApprovalRule` moved from `settings:write` to
`conversation:operate` the same day: revoking only makes the chats ask again.
The phone and a paired desktop reach these only this way; a device token is
refused the agents' `conversation.settle`, `.visit`, `.mark_unread`,
`.snooze`, `.highlight` and `.auto_settle` gateway tools.
A CLI's API key is a provider's key under the CLI's manifest id, read and set
with `providers.secretStatus`, `.setSecret` and `.clearSecret`. The desktop's
windows reach all of these only this way: their window IPC is gone.
`file-system` (2026-11-12) is the files on a BuildDog's machine by path:
`files.listDirectory`, `.readText`, `.exists`, `.checkWorkspaceFolder`,
`.projectLogo`, `.projectIcon`, `.searchContent`, `.cancelContentSearch` and
`.defaultWorkspaceParent` under `files:read`, the writes (`files.writeText`,
`.saveDroppedImage`, `.createFile`, `.createDirectory`, `.rename`, `.copy`,
`.move`, `.trash`) under `files:write`, and the `files.watchPath` stream. Every
BuildDog's core serves it, with `files-mention` (`files.search`, `files.stat` by
path, `files.readImage`, `files.repoRoot`), which no longer waits for the chat
surface. A client that is not an owner names a path only where it really is
inside the folders the BuildDog knows, and writes only inside its workspaces'
folders and the projects they file under (a worktree chat's project). A BuildDog with no Trash on its machine refuses `files.trash` in words.
Additive: an older BuildDog leaves the capability out, and the desktop's window
says the BuildDog does not serve its files. The desktop's windows reach the
files only this way: their window IPC is gone.
`git` (2026-11-13) is git on a BuildDog's machine, by the repository's folder:
the reads under `files:read` with the `git.checkoutChanged` and
`git.changelistsChanged` streams; staging, commits, resolved conflicts,
stashing and changelists under `files:write`. What moves a branch, rewrites
history or discards work, reaches a remote, touches the agents' worktrees, or
uses the GitHub account BuildDog holds (`github.*`) is an owner's as well. The
machine's version-control CLIs are `versionControl.*` under `providers:read`.
A client that is not an owner names a repository only inside the folders the
BuildDog knows. Additive: an older BuildDog leaves `git` out. The desktop's windows
reach git only this way, but for saving a patch through the system's save
dialog, which stays the shell's.
`worktrees` (2026-11-13) is the worktrees a BuildDog's agents run in: the
worktree pool (`worktrees.poolSnapshot`, `.poolSettings`,
`.setPoolSettings`, `.poolAction`), its dependency installs
(`worktrees.installs`, `.cancelInstall`), Settings ▸ Worktrees' inventory
(`worktrees.inventory`, `.removeOther`) and the agents' worktree steps
(`worktrees.create`, `.restore`, `.remove`, `.cleanupAgents`), with the
`worktrees.poolChanged` and `worktrees.installChanged` streams. All of them
are an owner's, with the reason in the table. Deleting settled chats
(`settledChats.planDelete` under `conversation:read`, `settledChats.delete`
under `conversation:operate`) reaches what a paired device's Delete on a chat
reaches. A folder on an SSH machine is refused in words. Additive: an older
BuildDog leaves `worktrees` out. The desktop's windows reach the pool and
settled-chat deletion only this way: their window IPC is gone.
`workspace-sync-views` (2026-11-30; `workspace-sync` from 2026-11-13 until
then) is the desktop's own windows' workspace
registry: `workspaceSync.snapshot`, `.eventsAfter` and the
`workspaceSync.events` stream (every recorded change, sequenced; the window
that made it hears it too and takes it once by its sequence; a server that
restarts numbers them from the start again, so a window reads the snapshot
again each time its connection opens and takes its sequence as the baseline,
whatever it held before), `.dispatch`
(one change from a named window, answered only once it is on disk: a new
workspace at once, any other change on the registry's own write delay; a
window sends a new workspace or a stamped edit again when its answer was lost,
before it reads the snapshot, and a new chat's window starts nothing of the
chat before its create is answered), `.lifecycle` (Settle, Un-settle, Snooze or
Wake on the reading the window made it on), `.setSettledChatsSettings` and
`.setModuleRunStates` (what only a desktop window knows; a browser's is
answered and not applied), the window's backup of its own settings (`workspaceBackup.*`) and the folders of
chats without a project (`projectlessChats.*`). `workspaceRegistry.needsHydration` and `workspaceRegistry.hydrate`, a window's one-time offer of the registry its own storage kept, were removed on 2026-12-02: an older window that asks is answered `unknown_method` and offers nothing. `launchSettings.migrate`, a window's one-time offer of the launch settings its own storage kept, was removed the same day, for the same reason: an older window that offers is answered `unknown_method`. Each is an owner's, with the
reason in the table, and every client holding an owner's grant is answered them
as the desktop's window is, whichever way it connects (since 2026-12-07; before
that a browser was refused `projectlessChats.*`, and an owner's connection over
the tailnet was held to the folders BuildDog knows). The registry's records cross as the desktop defines
them (`src/shared/workspace-sync.ts`), checked by main's registry. Mark unread
from a window is the chat's `conversation.markUnread`. The window's 14
`workspace-sync:*`, `workspace-registry:*`, `workspace-backup:*` and
`chats:projectless-*` IPC channels are gone; a desktop's window and its own
BuildDog are one build. Since 2026-11-30 a window holds chats by view: how it
arranges a chat (its layout, pane tabs, module state) is kept at the chat's
address in `chatViews`, a window lists `chats` and its `activeChat`, records
carry no arrangement, and `chat_view.place` and `chat_view.forget` give a
waiting view its address and take a forgotten machine's views out. Since
2026-12-03 the desktop records `chat_view.forget` once a machine's route is
removed, whoever asked for it, naming the Studios whose last route it was
(`environmentIds`), decided against every route it knows; every window lets go
of what it keeps of their chats, and the snapshot keeps each removal for 30
days (`removedEnvironments`) for a window that was not open to hear it. An
older window, reading neither, names them by its own views and list.
`chat_view.open` opens a chat in a window by its address (or, for a machine
that has not said its id, its route and chat id): the registry makes its view,
with an empty layout, when there is none, and moves it otherwise. It is the one
way any machine's chat opens in a window: another machine's chat opens at its
address, with no record here, and this Studio's own chat
opens only while its record is here (`no_chat_record` otherwise). It refuses an
open into a window it does not know (`unknown_window`), unless the open says it
makes that window (`newWindow`, Move to New Window). `chat_view.close {chat}`
takes a view out of its window and the registry (`chat_view.closed`); a window
does it when it has deleted another machine's chat there (or that machine said it was gone
already). No signal tells a desktop that another client deleted a chat: `conversations.changed`
only says to read a list again, and a list without a chat cannot tell a deleted chat from a
hidden or unreadable one. So a view of a paired desktop's chat that was deleted there stays
until it is closed here, and so does a view of an SSH machine's or a WSL distribution's chat:
since data format 10 a desktop keeps no copy of another machine's chat, so no removal here
names it. A `workspace.created` whose
record names another machine's chat (`remoteOrigin`, the retired attach path)
is refused (`remote_origin_retired`). One whose record still names the SSH
machine or WSL distribution its chat was a copy of (`environment`) is
accepted without that field: it is this computer's chat, with its `hostId`
(where its terminals run) kept. A command naming a view by a key the
registry has since changed (a waiting key it placed or merged, or an address a
window guessed while the view still waits) reaches that view only when exactly
one view the key could mean is held by the command's window; otherwise it is
refused (`unknown_chat_view`, `ambiguous_chat_view`), and its event carries the
registry's key. `chat_view.open` may carry `revealAgent {agentId, name}`, which
its `chat_view.opened` event repeats, so the window the chat opens in brings
that agent forward. `chat_view.placed` carries the registry's
outcome (`becomes`, `views`), which every window applies without ranking two
views of one address itself. It is a command inside `workspace-sync-views`, which a BuildDog without it has never
advertised, so it needs no capability or protocol change of its own; a
`workspace.removed` event names the views that went with the record
(`droppedChats`). That shape
is not additive, which is why the capability was renamed rather than the
protocol bumped: a server on the other side of the change offers its
registry under the other name (one a desktop started is updated to its
version first), while its chats, and every phone and paired desktop, keep
working on protocol 1. A desktop handing a workspace record over to a machine
without `workspace-sync-views` adds the empty layout that machine's records
require. `workspaceSync.snapshot`'s
answer carried `convertedChats`, where each record data format 10 let go of
stood for, until 2026-12-02; a window reads it as absent. A `workspace.created` queued
by a window before the change is still taken: its arrangement goes into the
chat's view.
`extension-editors` (2026-11-22) says the BuildDog opens files in its
extensions' custom editors: `extension.frame` takes `point: 'customEditors'`,
and a frame's `files.read` and `files.write` carry bytes (`encoding: 'base64'`),
the file's `sha256` and a write conditional on it (`expectedSha256`, refused
`conflict`). Offered with `extension-host`. A client opens a file in an
extension's editor only where it is offered, and in its text editor elsewhere.
`extension-frames` (2026-11-21) says the BuildDog draws its extensions'
surfaces in frames: `extension.frame` (the document one surface is drawn from)
and `extension.call` (a frame's host call, once per command id, naming the
frame document it came from as `frame`), under
`extensions:read`, each call held to the extension's approval, the approval
its document was built under (`frame_outdated` when that is less), and the
connection's own grant. A browser draws the frame inside
`/ext-frame-host/<hash>`. Offered with `extension-host`. A client draws no
extension surface without it.
`extension-host` (2026-11-18) is the `modules` capability renamed, with
everything it offered: modules are called extensions everywhere a person or a
client reads it. Its methods are `extension.read`, `.operate`, `.list`,
`.setEnabled`, `.install`, `.setTrust` (since replaced by `.approve`), `.uninstall`, `.installed`,
`.rendererEntries`, `.setAppState` and `.reportRegistry`, its streams
`extension.events`, `.notifications` and `.changed`, the host service
`extensionUsage.query`, under the scopes
`extensions:read` and `extensions:operate` (permissions `extension:read` and
`extension:operate`), and its refusals `extension_unavailable` and
`extension_method_unknown`; params and results are unchanged. The agents'
`module.list` and `module.status` are `extension.list` and `extension.status`:
a paired device reaches them under its workspace scope, as before, and a WSL
agent through the relay, where of the `extension` family only these two
cross (`EXTENSION_READ_TOOLS`). No `module.*` method or tool, `modules`
capability or `modules:*` scope is served or read any more. There were no
users yet (owner ruling 2026-11-19), so nothing bridges the two names: a grant
holding a `modules:*` scope reaches no extension until it is given
`extensions:*`, and a client and a BuildDog on either side of the rename see
each other's extensions as absent. The paragraphs above and below keep the
names each change used at the time.
`extensions` (2026-11-13) is what a desktop's BuildDog is extended with beyond
its modules: the marketplace's registry and each installed entry against it
(`marketplace.read`, `.updateStates`), the agent CLIs' plugin catalogue
(`cliPlugins.list`, `.availability`, `.launchPreview`) and the hosted feeds
(`cardFeed.get` with the `cardFeed.changed` stream, `sourcesFeed.get`), all
under `providers:read`; BuildDog's own plugin in a workspace
(`studioPlugin.status`) under `files:read`, in a folder the BuildDog knows for a
client that is not an owner. Reviewing an entry, installing, updating and
removing it (`marketplace.verify`, `.install`, `.update`, `.uninstall`) and
making an extension project (`extensionScaffold.*`) are an owner's, with the reason in
the table: they fetch code to run on the machine, approve it, or write outside
the folders the BuildDog knows. A review's one-time approval is spent by the
install it approves, and checked by the BuildDog as strictly as before. The
`modules` capability gains `module.installed` and `module.rendererEntries`
(`modules:read`), `module.setAppState` (`settings:write`),
`module.reportRegistry` (an owner's: the BuildDog's own window reports it) and the `module.changed` stream.
Additive: a BuildDog without a desktop around it (a WSL or SSH server) leaves
`extensions` out. The desktop's windows reach all of these only this way:
their window IPC is gone, but for showing an extension's folder in the file
manager, which stays the shell's.
`marketplace.resolveGithub` and `marketplace.installGithub` (2026-11-13), the
review and install of a plugin bundle from a GitHub repository, were removed on
2026-11-22 with the plugin bundle and the inline MCP registry entry: skills, MCP
servers and model providers arrive as contributions in an extension's
extension.json. A BuildDog answers both `unknown_method`; the install envelope no
longer carries `mcpSettings` or `mcpClients`, and a client that still sends them
is not refused, they are dropped. Installing an extension from a repository
returns with the catalogue.
`artifacts` (2026-11-13) is where a desktop's BuildDog publishes its agents'
pages: Settings ▸ Artifacts (`artifacts.settings`), setting the host up
(`artifacts.setUp`, a mutation under its `commandId`), and the question an
agent's `artifacts.setup` tool puts to the person (the
`artifacts.setupQuestions` stream, every open question whole at subscribing
and on each change, answered with `artifacts.answerSetupQuestion`). Every one
is an owner's, with its reason in the table: the setting names the host and
account and whether a token is held, a set-up signs in with this machine's
credentials and seals the token it is given with the BuildDog's own cipher, and
a yes is the person's at this machine. The token is never in an answer.
Additive: a WSL or SSH server leaves `artifacts` out. The desktop's windows
reach these only this way: their window IPC is gone. The agents'
`artifacts.*` tools are the server's own in both modes, over the same
service; the shell is asked only for a page's picture and, with no window
showing, a native question.
Removed (2026-12-08): the `artifacts` capability, `artifacts.settings`,
`artifacts.setUp`, `artifacts.answerSetupQuestion` and the
`artifacts.setupQuestions` stream, with the agents' `artifacts.*` tools and
the publishing behind them. BuildDog no longer publishes its agents' pages. A
BuildDog from now on leaves the capability out of its welcome, answers the
methods `unknown_method` and a subscription to the stream `unknown_topic`, and
the connection carries on. Only a desktop's own window ever called them, and a
window and its BuildDog are one build, so no paired desktop or phone asked. An
older window left open asks for the capability first and finds none. An agent
that calls one of the tools is answered as for any tool the gateway does not
have, and a chat that holds such calls still opens: they are drawn as any tool
call is. The toolset name `artifacts` stays reserved, so no app's tool takes
it. Pages that were published stay where they are, and so do the files the
feature kept in the data folder (`artifacts/`, `artifacts.json`,
`artifacts-settings.json`, `artifacts-cloudflare-token.bin`): nothing reads
them, and they remain among the entries a data folder is known by.

`access` (2026-11-13) is who may reach a BuildDog's agents from its machine: the
gateway's status (`gateway.status`), the tokens its loopback HTTP endpoint
admits (`mcpHttp.status`, `.create`, `.revoke`), and the apps paired with its
owner socket (`localApps.status`, `.offer`, `.cancelOffer`, `.revoke`,
`.setReach`, and the `localApps.changed` stream, whole at subscribing and on
each change). Every one is an owner's. A method or stream may now say `window`
(its reason, always with `owner`): the server serves it only to a connection
the window listener admitted with a ticket main minted for one of its windows,
and refuses it `owner_required` to every other, an owner's web tab, a script
holding the owner's credential and the shell included. Minting an HTTP token
and all of local app pairing say it, so a stolen browser session or a paired
app cannot mint the next way in. A web tab still lists and revokes the HTTP
clients; before, its tunnel could also mint a token, and now Settings there
says a new one is made in the desktop app, or on the server's machine with
`studio-server mcp-token --name <client>` (which posts the run file's key to
the web listener's `/mcp-http/mint`, as `studio-server pair` does to
`/pair/mint`; same build on both ends). Same build on both ends: the
window's 4 `automation:*` and 6 `studio-local-apps:*` IPC channels are gone.

`web-devices` (2026-11-13) is the browsers paired with a BuildDog's web listener,
offered only by a BuildDog that runs one, once its front door has started:
`webDevices.status`, `.revoke`, `.approve` (with the six digits the asking
browser shows), `.decline`, and the `webDevices.changed` stream, whole at
subscribing and on each change, the asking browser's own row marked `current`.
Each is an owner's, an owner's web tab included. Nothing answers a credential:
there is no method for a pairing link, so a tab no longer makes one; another
browser is paired by approval, or with `studio-server pair` on the machine.
Same build on both ends: a web tab's 7 `web:devices:*` tunnel channels are gone,
and so are its 3 `web:embeds:*` channels, which nothing called (embeds are made
with `studio-server embed`).

`web-tab` (2026-11-26) is what a web tab asks of the BuildDog that served it,
offered only by a BuildDog that runs the web listener, once its front door has
started: `webFolders.browse` (the folder browser that stands in for the native
folder picker), `webPreviews.list`, `.open` (under a command id, naming the
loopback `host` the tab was opened on) and `.close`, and the
`webPreviews.changed` stream (this browser's open previews, whole at
subscribing and on each change). Each is an owner's, an owner's web tab
included. A browser paired over the tailnet is shown no port, because a
preview opens on the loopback of the BuildDog's machine; since 2026-12-07 it is
shown folders as one on that machine is. Same build on both ends: a web tab's `web:browse-folders` and 4
`web:previews:*` tunnel channels are gone, and with them `/ws/ipc`: a tab
reaches its BuildDog on `/ws` alone. `terminal.peek` and
`terminal.refreshPullRequests` (owner-only, as every `terminal.*` method)
replace a window's `conversation-peek:read` and `pullRequest:refreshForSession`
IPC; its `agent:compact` channel had no caller and has no method. IPC between
a window and the desktop app's main process now carries the shell's own
channels only (`src/shared/ipc-inventory.ts`), and the permission
`preview:operate`, which no method needs, is gone.

`tailnet` (2026-11-13) is who reaches a BuildDog over the tailnet, and the
machines it drives: its listener (`tailnet.status`, `.liveState`,
`.setEnabled`, `.setHttps`, `.offerPairing`, `.cancelPairing`,
`.approvePairRequest`, `.denyPairRequest`, `.revokeDevice`,
`.updateDeviceScopes`, `.forgetMachine`, `.resetMcpRegistrations`, `.peers`,
`.shares`, `.share`, `.unshare`, and the `tailnet.changed` stream) and
pairing with another machine (`mesh.connections`, `.liveState`, `.pair`,
`.requestPairing`, `.cancelPairing`, `.forget`, and the `mesh.changed`
stream). Every one is an owner's; the mutations carry a `commandId`. What
lets someone in or answers a code says `window`: turning the listener or
HTTPS on, offering or approving a pairing, widening a device, sharing a dev
server, the peer sweep, and pairing with another machine, its live state and
its stream (which carry the code read out to the person there). The rest, a
web tab included, read or narrow: status, live connections and their stream,
withdrawing an offer, declining, revoking, forgetting, MCP registrations, the
shares and unsharing, the machines this one drives. Both streams deliver the
state as it stands on subscribing (an event of kind `current`) and then each
change, so a client that reconnects is current again. An approval from a
window is the only one that may let an MCP client's OAuth sign-in in, as the
IPC-only approval was. The agents' local-socket `tailnet.*` tools are
unchanged. Same build on both ends: the window's 17 `tailnet:*` IPC channels,
the 6 `mesh:*` pairing channels and the `mesh:event` push are gone;
`remote:open-requested` stays, the shell's push that opens the Remote
popover.

`execution-hosts` (2026-11-14) is the machines a desktop's computer offers:
itself and, on Windows, its WSL distributions, each with how its BuildDog
server stands (`hosts.list`, with `refresh` and `all`, and the
`hosts.changed` stream, which carries nothing: the client lists again).
Offered by a desktop's BuildDog only; a WSL distribution's or an SSH machine's
BuildDog is one of those machines and offers none. Both are an owner's, and no
paired device reaches them, nor a distribution's chats, which are reached
from the desktop alone. New chat's folder picker asks a
distribution's own BuildDog where it keeps projects
(`files.defaultWorkspaceParent`) instead. Same build on both ends: the
window's `hosts:list`, `hosts:home` and `hosts:changed` channels are gone,
and with them the last channel the window routed to its server.
Every method names its scope in `STUDIO_METHODS`,
typed over the method map so a method without one does not compile.

#### Reaching a BuildDog outside the window

A paired desktop, a server inside WSL or on an SSH machine runs on its own
and can outlive several releases of the client that reaches it, so a refusal
at the handshake cannot be the end of the conversation. `update-session`
(2026-11-12) keeps one: a client that lists it in its hello's
`client.capabilities`, and authenticates with a token, is answered with an
`incompatible` frame in place of the `welcome` when the two windows do not
meet. The frame says who the BuildDog is (`server`, `environment`, its
`protocolVersion` and `minProtocolVersion`), which side is behind
(`compatibility`: `client-outdated` or `server-outdated`, from the client's
side), why in words naming both numbers, and how the BuildDog is updated
(`update`, the `update.status` answer). The connection then serves only
`update.status` and `update.start`; anything else is refused
`unsupported_protocol_version`, a subscription not retryable. A client that
does not list the capability is closed with `bye` as before, naming the
BuildDog's own `protocolVersion` and `minProtocolVersion` so it can still tell
which side is behind (`presentStudioFailure` in the client runtime), and a
pairing code is never spent on a client that could not use the token.
`studioCompatibility` reads the same four states (`compatible`,
`client-outdated`, `server-outdated`, `unknown`) from any window a client has
heard: a welcome, this frame, a discovery file.

`update.status` (no scope: any authenticated client may learn how to recover)
answers `method`: `self` for a desktop, which updates itself through its app
updater; `bootstrap` for a server a desktop installed (inside WSL, or over
SSH), which that desktop replaces when it next connects; `manual` for one
started by hand. `manual` carries the words for the last two. `update.start`
(a mutation with a `commandId`, scope `environment:maintain`; the same
`commandId` asked again, even after the restart, is answered as it was) asks a `self`
BuildDog to check, download, drain its running turns and restart into the new
version; it is answered before the restart, and the client reads the outcome
from the next welcome's version or `lastFailure`. A desktop installs what its
update channel offers, so a `targetVersion` it does not offer is refused, and
so is an installation that needs an administrator, which Windows asks for at
that PC. A BuildDog that does not update itself refuses it `update_unavailable`
with its words. Owners hold
`environment:maintain`, a browser of the owner's on the tailnet included (since
2026-12-07; before that it was never given one); a paired app holds it only
when Settings gave it.

A server's data directory says the format its files are in
(`<data>/format.json`, `{ format, writtenBy }`; `src/server/environment/
data-format.ts`). A server refuses to start on data in a newer format than it
reads ("this data was written by BuildDog X; update this server"), so a server
rolled back to an older tree never rewrites, or sets aside, what a newer one
wrote. There are no steps from one format to the next (since format 11,
2026-12-02): a folder in an older format is set aside whole, beside it under a
dated name, and the server starts with an empty one. So an SSH machine or WSL
distribution a newer desktop updates starts fresh there too, and pairs again;
an older desktop that reaches a newer server's data is refused in words.
`docs/data-folder.md` says what moves, what stays, and how to go back.

**The `incompatible` frame, `update.status`, `update.start`, their params,
results and codes never change shape**, since they are what two ends that
disagree on everything else still speak; and neither does the `hello`. Members
are only ever added, optional; a client reads an update `method` it does not
know as `manual`, a `state` as `idle` and an environment's `hostKind` as
`other`, and cuts words and versions to their bounds instead of refusing the
frame. `packages/studio-protocol/test/update.test.ts`
pins them. The SDK's `openStudioUpdateSession` is the client side.

The pack check (`npm run test:studio-packages:pack`) installs the packed
tarball beside the conversation protocol's and checks both module systems and
Node16 declarations.

### The embed's `postMessage` wire

A page that frames BuildDog's embedded conversation view
(`/embed/conversation/<id>`) talks to the frame by `postMessage`, and the two
update separately: the frame is served by whichever BuildDog the embed points
at, the page by whoever wrote it. Every message carries an integer `v`, now 1.

- The frame posts `ready` (with the embed's id), `resize` (its content
  height), `link` (a link the person clicked, for the page to open), `state`
  (how many turns, and whether one is running) and `error` (a code). It posts
  only to the embed's registered origins, never `'*'`.
- The page may post `theme` (`light`, `dark` or `system`), `token` (the
  embed's token, for a page that keeps it out of the frame's address) and
  `scrollTo` (a turn). The frame accepts a message only from its parent and
  from a registered origin; it ignores a `type` it does not know and answers
  a `v` it does not know with `error { code: 'unsupported_version' }`.
- No message makes the frame send, answer or navigate. A new message type is
  additive and needs no bump; a change to an existing message's meaning bumps
  `v`, and the frame then accepts the old and the new for one version.

## Changing a wire format

If your change alters anything that crosses either wire, do all of this:

1. **Decide which it is.** Additive → a new capability on the BuildDog welcome
   (`STUDIO_CAPABILITIES`, or a conversation capability the package names), no
   version bump. Otherwise → a version bump.
2. **If you bump**, move the current version and the minimum together so the
   window stays one version wide, and leave the code that reads the previous
   shape in place for that one release. A bump that also drops the old reader
   refuses every peer that has not updated yet, which is what the window exists
   to prevent.
3. **Check every enforcement site.** They must agree, or a peer is accepted by
   one and refused by another. Today:
   `git grep -n 'protocolVersion' -- src | grep -v test` and
   `git grep -n 'transportVersion' -- src`. Note that the sites include the
   validators for records read back off **this machine's own disk** — a check
   pinned to the current version alone unpairs every device paired before the
   bump, silently, on the first restart after it.
4. **Test the edge, not the middle.** A peer inside the window is accepted, one
   outside it is refused, and the refusal names both versions. The existing
   examples are in `src/main/automation/tailnet-transport-version.test.ts`,
   `src/main/automation/tailnet/tailnet-retired-routes.test.ts` and
   `src/server/rpc/studio-rpc.test.ts` (the BuildDog protocol's window).
5. **Update the phone's use of it in the same change.** The phone imports the
   protocol package itself (see "The phone's reads are BuildDog protocol
   methods" above), so a shape change reaches its typecheck; what it does with a new
   member is still yours to write. The window is the grace period a bump needs,
   not permission to skip the other side.
6. **Update this file**, if what you changed is the policy rather than an
   instance of it.

## Bumps that have happened

### Tailnet transport 3 — the lanes leave the tailnet (2026-11-14)

**Breaking, deliberately, with no window.** Every client follows and drives
chats, boards and its reads on the BuildDog protocol at `/tailnet/v1/studio`: the
phone's chats (2026-11-13), its boards, and a paired desktop's chats. What a
build on transport 2 used instead went: the conversation lane
(`/tailnet/v1/conversation`), the change feed (`/tailnet/v1/events`), the canvas
lane (`/tailnet/v1/canvas`), and the `upload`, `conversation-image`,
`conversation-files` and `conversation-commands` routes, with the capability
list `health`, `identity` and `pair` carried. A window would have kept routes
nothing current reads, so the minimum moved with the version:

- An older phone reads `transportVersion: 3` on `health` and says "Update the
  app" on the desktop's row, and a route it still asks for answers `426
client_update_required` with the sentence.
- An older paired desktop's identity read refuses transport 3 by name; a
  current desktop refuses one on 2 the same way, naming both versions.
- The phone keeps no version window of its own: it shows the version, and
  meets skew in the BuildDog handshake.

### 4 — the members nothing produces leave the wire (2026-09-16)

**Breaking, deliberately, and for the same reason as 3.** Taking the Sprint Engine
off the wire left members no desktop could produce: the `workspaces` collection
(always `[]`, with its `switchboard` / `watchtower` kinds, nine workspace
capabilities, detail shapes and the `desktopWorkspaces` snapshot collection), the
`roadmaps` rider, the always-`undefined` `statePath`, and the `python_tool_failed`
error code. All of it is deleted. `mobileControlProtocolVersion` moved 3 -> 4 and
the window moved with it, to `[3, 4]`. The package published `4.0.0`.

Removing `desktopWorkspaces` from the collection list is what makes this a bump
rather than a quiet tidy: a v3 phone that asked for it would now be refused with
`invalid_payload`.

As with 3, pre-release: no users and no paired devices. The phone's mirror moved
in the same coordinated change, with both sha256 pins set to the same new hash.
Step 2's one-release grace reader was skipped for the same reason as in 3; the
window is still one version wide and still enforced, and nothing reads v3.

The member-by-member list was in the protocol package's `CHANGELOG.md`, removed
with the package; `git show 84500b7f2:packages/mobile-control-protocol/CHANGELOG.md`
still has it.

### 3 — the Sprint Engine leaves the wire (2026-09-16)

**Breaking, and deliberately so.** `sprintEngines` was a required member of the
snapshot; the nine sprint commands, the eight sprint capabilities, their relay
scopes, the role catalogue and the `sprintengine` workspace kind were all wire
vocabulary. All of it is deleted. `mobileControlProtocolVersion` moved 2 -> 3 and
the window moved with it, to `[2, 3]`. The package published `3.0.0`.

**Why it could not be additive.** The Sprint Engine moved out of the
desktop into a signed module, and the desktop stopped being able to serve any of
it. It kept emitting `sprintEngines: []` anyway, and the phone kept demanding
the key, because removing a required member is not additive: a desktop that
dropped it while the phone still required it would fail EVERY snapshot read on
the phone with `invalid_payload`, taking the rest of the snapshot down with the
runs. Emitting an empty array forever was the right answer while a paired phone
existed. It also meant the wire carried a large vocabulary — a whole run type
tree, nine commands, eight capabilities — that nothing on either side could
produce or act on.

**What made it possible.** Pre-release: no users, no published consumers, no
paired devices to protect. Both halves — this package and the phone's mirror of
it — moved in one coordinated change, with both sha256 pins set to the new shared
hash in that same change.

**Where this departs from step 2 below.** Step 2 says a bump leaves the code that
reads the previous shape in place for one release, so the window is a grace
period rather than an outage. That was skipped on purpose here: there is no
deployed peer to grant grace to, and a retained v2 reader would have been a copy
of exactly the vocabulary the change exists to delete. The window itself is still
one version wide and still enforced; nothing reads v2.

The member-by-member list was in the protocol package's `CHANGELOG.md`, removed
with the package; `git show 84500b7f2:packages/mobile-control-protocol/CHANGELOG.md`
still has it.

## Withdrawals that did not bump

### Terminals leave the tailnet (2026-09-29)

**Not a bump, and the tailnet transport stays at 2.** Owner ruling: nothing
about a terminal crosses the tailnet any more; what a paired device reads,
drives and starts is a conversation. Everything that went is one of the shapes
this file already says a peer must tolerate, so no peer on version 1 or 2 is
refused over it:

- **Two capabilities withdrawn**, `sliced-frames` and `terminal-resume`. Both
  described the terminal stream. A capability is what a peer asks before relying
  on a feature, and a build that stops advertising one is read as not having it
  — the case "withdrawn by a build that keeps the version" above.
- **The route**, `/tailnet/v1/terminal`. An upgrade there is answered 404, which
  is what a peer from before the route existed answered.
- **Tools off the tailnet**, `terminal.list`, `terminal.create`,
  `agent.launch` and `automation.run`. They still exist and
  are served on the local socket, to the agents and MCP clients on this machine;
  a paired device's `tools/list` no longer names them, and a call to one is
  refused as `tailnet_local_only`, the refusal the `tailnet.*` family already
  had. Since 2026-12-08 a device paired with `machine:operate`, the owner's
  own, is served every tool but the `tailnet.*` family and the ones that act
  for a calling agent's own chat (`pull_request.*`, `local_server.*`, `file.*`,
  `plugin.*`, `worktree.*`, `subagent.*` and `conversation.compact`). It is not
  held to this machine's projects or to its own workspaces, and it reaches a
  chat on an SSH machine or in a WSL distribution through this computer. `tools/list` is read on every connection and never pinned, so a shorter
  list is a shape every peer already reads.
- **A change-feed kind**, `terminals`. No `changed` frame names it, and the
  `hello` frame's `revisions` map no longer has its key. That map is keyed by
  the lists this machine announces and has grown a key before (`conversations`)
  without a bump; a key a build does not announce is absent, the same as it was
  before the key existed.
- **Two scopes**, `terminal:observe` and `terminal:control`, retired the way the
  Horizon scopes were: `normalizeTailnetScopes` drops a scope outside the
  vocabulary, so a device stored with them loads with the rest of its grant, a
  pair request naming them is read without them, and a peer reading a grant
  list sees a shorter list, which a grant list always could be.
- **The upload route** keeps its path, its `upload` capability and its
  conversation shape. Its terminal branch — a file written into a session's
  folder — is gone, and the `kind=conversation` older phones send is accepted
  and no longer needed.

The phone's side of this is its own change: it stops asking for terminals.
Nothing in `src/main/mobile/control/protocol.ts` changed, so the mobile-control
version stays at 4.

### Automations leave the phone (2026-09-29)

**Not a bump, and the mobile-control version stays at 4, window `[3, 4]`.**
Owner ruling: the phone does not show or drive automations any more. What
left `src/main/mobile/control/protocol.ts`:

- **The snapshot member** `automations`, with its types
  (`MobileControlAutomationSnapshot`, `MobileControlAutomationRunSummary`,
  `MobileControlAutomationRunStatus`) and the producer's caps
  (`automationsPerProjectMax`, `automationRecentRunsMax`,
  `automationRunTextMaxChars`). The member was optional and already absent
  whenever a desktop had no automations to show, so a snapshot without it is
  one every v3 and v4 phone reads. That is why this is not the case "a field
  that is removed" in the bump rule above: nothing about whether it may be
  absent changed.
- **The collection** `automations` from `mobileSnapshotCollections`. This is
  the part that would have been a bump — it is what made v4 one — because
  phones built before this ask for `automations` on every read,
  and `workspace.snapshot` refuses a name it does not know. So the name is kept
  as a retired collection (`retiredMobileSnapshotCollections`): accepted in
  `include`, and answered with nothing, the way the upload route still accepts
  the `kind` older phones send.
- **The command** `automations.control`, with `AutomationsControlCommand`,
  `MobileControlAutomationAction` and the `task_not_ready` error code only it
  produced. A command is advertised in the snapshot's `commands` strings, and
  the tailnet never advertised this one: the gateway's `workspace.mobile_command`
  allowlist never held it, so since the hosted relay went
  (2026-09-27) no transport served it. A phone that sends it is refused
  `command_not_supported` by the gateway, as before.

The phone's mirror drops the same members in its own companion change. On the
desktop, automations are unchanged, and `automation.run` stays a local-socket
tool.

## What never changes without a bump

- The meaning of an existing field.
- The type of an existing field.
- Whether an existing field may be absent.
- The shape of anything under `health` on the tailnet transport, which is read by
  peers that have never paired with us and may be several releases behind.
