# Launch settings ownership

Who owns the settings an agent launch is composed from, how a window reads
and changes them, and how a profile from before this arrangement was carried
over.

The settings in question are seven fields, one record:

- `cliRuntimes` — each agent CLI's command on this machine and the model ids
  the person added to it;
- `hosts` — per machine on this computer other than this one (each WSL
  distribution on Windows, keyed `wsl:<distro>`): whether it is offered for
  new chats, its own CLI commands, the environment every launch there exports,
  and its terminal shell. Schema version 2 replaced the per-CLI WSL switch with
  it; a version-1 record is read through the same normalizer and loses only
  the switch;
- `mcp` — the MCP config sync switch and the installed servers;
- `projectKnowledgeRoots` — the knowledge base per project: a folder, a GitHub
  repository with its local copy, or an MCP server (`src/shared/knowledge-base.ts`).
  A string is a folder relative to the project, as it was kept before the
  kinds, and is still read. Set over `knowledgeBase.set`, which fills in what
  a kind needs, on the machine whose chats use it;
- `lastSelectedCli` — the CLI a spawn runs on when the caller names none;
- `lastAgentSpawnPermissionPreset` — the permission preset a spawn defaults
  to;
- `cliPermissionPresets` — the preset a spawn on each CLI launches with, keyed
  by CLI id: what the spawn footer's picker last chose for that runtime. A CLI
  with no entry reads `lastAgentSpawnPermissionPreset`, and every launch, in a
  window or in main, resolves `requested ?? cliPermissionPresets[cli] ??
lastAgentSpawnPermissionPreset` (`resolveAgentSpawnPermissionPreset`).
- `projectUsage` — where chats were started, per project folder: a frecency
  score, the latest use and a use count (`src/shared/project-frecency.ts`).
  The New chat project picker lists by it, and `workspace.list` hands it to a
  paired phone. A patch's `projectUse` adds one use rather than replacing the
  map, so a window's New chat and a phone's, recorded by main, both count.
- `projectNewChatWorktree` — where each project's New chat last left its
  Worktree switch, keyed by project root (`src/shared/new-chat-memory.ts`).
  A project with no entry opens its new chats in a worktree. Set over
  `newChatMemory.set` as the person turns the switch, from the desktop, a
  paired desktop or the phone, on the machine whose chats it is about.

The shapes and the patch rules are in `src/shared/launch-settings.ts`.

## Main is the single owner

Main holds the one authoritative record, in `agent-launch-settings.json` under
userData (`src/main/launch-settings-store.ts`). The file name is the one the
earlier mirror used, so an existing profile keeps its record. Writes are
atomic (temporary file, then rename), queued behind one another, and carry a
monotonic revision and the process boundary they came through. A write that
changes nothing is not a revision: no bump, no file write, no broadcast.

Everything in main that composes a launch reads the record synchronously
through `get()`: the agent-launch service, the terminal runtime's spawn
permission default, and the model discovery pass main starts on its own at
boot or after an install. None of them needs a window to be open.

Windows do not author these settings any more. The store's
`appSettings.cliRuntimes`, `hosts`, `mcp`, `projectKnowledgeRoots`,
`lastSelectedCli`, `lastAgentSpawnPermissionPreset` and `cliPermissionPresets` are a read model of main's record
(`src/renderer/src/store/launchSettingsClient.ts`), and they are not persisted
to localStorage.

Before this change the renderer authored the five fields in localStorage and
pushed the whole record to main on every change, and main kept a copy. Two
windows could each push a stale copy of the other's edit, and a headless
launch only saw what the last window to open had pushed.

## Methods

A window reaches the record over its BuildDog connection, as every other client
does (`packages/studio-protocol/src/agent-settings.ts`). All four are an
owner's only: the record names the program each CLI and MCP server runs on the
machine and a preset's arguments, and holds the MCP servers' environment,
which carries their keys.

| Method                   | Kind   | What it carries                                                                                     |
| ------------------------ | ------ | --------------------------------------------------------------------------------------------------- |
| `launchSettings.get`     | call   | The record (null before any write) and the settings in force, which is what a window shows at boot. |
| `launchSettings.update`  | call   | A partial patch. Answered with the record the BuildDog now holds.                                   |
| `launchSettings.changed` | stream | The new record, after every write that changed it, whoever made it.                                 |

A patch names only what it changes. A CLI's runtime is replaced whole and the
other CLIs are untouched; the MCP switch and each server are separate fields,
so adding one server does not rewrite the rest; each knowledge root is its own
key. `null` removes an entry, or returns a scalar to "never chosen".

## How a window uses them

At boot the window subscribes to `changed` first, so nothing is missed, then
reads the record with `get`. The workspace window does not render until that
read has finished (bounded by the same three-second limit as the third-party
module boot), so no picker shows a CLI or a preset the person never chose.

Every existing setter keeps its signature. It applies the change to the store
at once, so a control does not lag, and sends main the patch for the part it
changed. What the store ends up holding is main's answer:

- a record is adopted only when its revision is newer than the last one the
  window adopted, so a late echo cannot undo a newer value;
- while the window has an update in flight nothing is adopted; when the last
  one settles, the newest record seen is, which also reverts an optimistic
  change main refused or never received.

A record is read into `appSettings` through the same normalizers a hydration
uses, so a never-chosen CLI or preset reads as the app default and the
default runtimes are filled in, exactly as before.

## Older copies in a window

A window's settings envelope written before main held these settings may
still carry them. The window ignores them: it never shows them and never
offers them to main, whose record (or, with none, its defaults) is the one
read. A window's storage is not set aside with an older data folder, so this
is what keeps an older build's launch settings, and the keys an MCP server's
settings may hold, out of a fresh one. The next settings write leaves them
out of the envelope.

An old file that held bare settings with no revision still reads, and an
update is applied on top of it so its other fields carry forward.

A backup restore after a wiped localStorage brings back the fields this window
owns (recent folders, sidebar state and the rest) but not the launch settings:
those were never in localStorage's care and main's file still has them.

The per-CLI permission presets an older window kept under their own
localStorage key (`sprintengine.cli-permission-presets`) are not read either.
