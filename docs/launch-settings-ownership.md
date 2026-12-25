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
localStorage key (`builddog.cli-permission-presets`) are not read either.

## Settings that travel to the servers a desktop owns

A desktop reaches servers of its own: one in each WSL distribution, one on
each SSH machine and one in each chat container. Each keeps its own launch
settings and its own stores, and a window's Settings writes only to the
desktop's server. A setting that the chat's own server reads, and that the
person means for every chat, therefore has to be carried there. Otherwise a
chat in WSL ignores it.

`src/shared/person-settings.ts` is the one list. Every field of the launch
settings is in it, and the type check fails for a field that is not, so a new
setting cannot be added without deciding where it belongs. The stores beside
the launch settings that travel are listed there too, member by member.

| Setting                                                                        | Where it belongs                                  |
| ------------------------------------------------------------------------------ | ------------------------------------------------- |
| `autoCompactChats`, `worktreeBranchPrefix`, `lastSelectedCli`, `speech`        | The person's: travels                             |
| `lastAgentSpawnPermissionPreset`, `cliPermissionPresets`, `cliPermissionModes` | The person's: travels                             |
| `cliRuntimes[cli].models` and `.removedModels`                                 | The person's: travels                             |
| `cliRuntimes[cli].command`                                                     | The machine's: stays                              |
| `hosts['wsl:<distro>'].cliCommands` and `.env`                                 | That distribution's: handed to its server alone   |
| The rest of a `hosts` entry (`enabled`, `shell`, `serverTransport`)            | The desktop's: stays                              |
| `machineMarks`, `layoutTemplates`                                              | Items of the home machine's own, not in this push |
| `projectKnowledgeRoots`, `projectUsage`, `projectNewChatWorktree`              | The machine's: stays                              |
| `residents`, and the agents that the person added                              | The machine's: stays                              |
| `mcp`                                                                          | Not decided: stays for now                        |
| Model-written titles and the writing style (`textGeneration`)                  | The person's: travels                             |
| Settled chats (auto-settle, settle on merge, keep chats with open PRs)         | The person's: travels                             |
| The usage-limit resume switch                                                  | The person's: travels                             |
| Which setup the agents read (BuildDog's own or the global one)                 | The person's: travels                             |

How it moves:

- The desktop's server (`server/core/person-settings-push.ts`) follows each
  server that it owns on its own owner connection to it: a WSL distribution
  when the core connects to it, and an SSH machine or a chat container when
  main says that it has connected. It hands that server the person's settings
  with `personSettings.apply` at once, and again whenever one of them changes.
  What it last sent is remembered for each server, so a change elsewhere in
  the same stores sends nothing. A push that failed goes again with the next
  change, or when the server connects again. Paired desktops are not sent
  this push. They keep the same settings through the home machine, below.
- The server takes the settings as `system` writes to its own stores
  (`server/core/person-settings-receiver.ts`). The desktop is the source, so a
  later push replaces an earlier one. The person's launch fields are replaced
  whole. Each CLI keeps the command that the server holds, and takes the
  models that the desktop names for it. The permission level that each CLI
  defaults to is the desktop's too, so a chat that an agent starts there
  without naming a level gets the one that the person chose. A desktop's own server refuses the
  method (`unavailable`), and it is an owner's only.
- A WSL distribution is also handed its own entry. Its server takes the
  commands as its own `cliRuntimes[cli].command` (an empty one is found on its
  own PATH), and the environment as its own `hosts.local.env`, which every
  launch there exports (`getTerminalEnv`). Before this, only the terminals
  that the desktop opens there with `wsl.exe` used them.
- The agents' setup is chosen on the server through its own setup service,
  so its windows and its shell hear the change as if the person had chosen
  it there.
- The settled chats travel once the desktop has heard the person's choice.
  The rest sweep runs where the chat is, on every server that the desktop
  owns as well as on the desktop. Such a server holds no windows, so the
  desktop also tells it which of its chats the desktop's windows have in
  front (`workspaceSync.setShownChats`, from
  `server/core/shown-chats-push.ts`), on connect and whenever that changes.
  The sweep there waits until it has heard both, and it never settles a chat
  that is on screen. Without `gh` on that machine, its merges are not seen,
  so a chat there settles on its quiet days and not on a merge.
- The usage-limit switch has one owner, the desktop. A chat's "Always resume
  at reset" is answered by the chat's own server, which turns its own switch
  on and says that it was turned on there (`turnedOnHere`). The desktop
  follows each server's resumes, and when one that it told "off" says that, it
  turns its own on too. The next push then carries that to every server, and
  Settings shows it. A switch that is on because another desktop pushed it is
  not read back, since that desktop may hold an older choice.

The person's other desktops keep the same settings through the home machine
(`docs/design/home-machine.md`). Each setting that is the person's is an item
there under a name of its own (`src/shared/person-preferences.ts`), so two
desktops that change different settings never conflict. Two
settings travel in the push above and not to another desktop. Which setup the
agents read does not, because a desktop in the global setup shares no setup
files. `lastSelectedCli` does not, because it changes with every use and can
name an agent that the other desktop lacks. What a
desktop takes from the home machine it writes to its own stores, so the push
then carries it on to the servers that it owns.

The desktop's server is also the one that keeps the titles setting, the
writing style and Settled chats. A window reads them with
`personSettings.held`, follows `personSettings.changed`, and gives the server
its own copy only when the server has none.

A known limit: an SSH machine that two desktops reach takes the settings of
whichever desktop pushed last. Its list of chats on screen is kept for each
desktop apart, by the desktop's Studio id, so a chat in front on either
desktop is never settled. A desktop's list stays while it is away, and its
next list replaces it when it connects again.
