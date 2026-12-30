# The data folder and its database

Each BuildDog server keeps its records in its data folder: the desktop's own
server, each WSL distribution's, each SSH machine's, each standalone server and
each profile (`data-<profileId>`) has its own. Only the server that holds the
folder's run lock (`run/studio.lock`) opens it, so there is one writer.

## What is in the database

`<data>/studio.sqlite` (with `studio.sqlite-wal` and `studio.sqlite-shm` beside
it while the server runs) holds the records. Its code is in `src/server/db/`.

- a launched chat's first message, the "always allow" approval rules, the
  launch notices, the prompts a person sent each terminal agent;
- the devices paired with this BuildDog and the machines it is paired with,
  browser sessions, embeds, linked local servers, apps' toolsets, file views,
  extension approvals;
- chat history: each chat's events and command receipts, the chat list's rows,
  search, the list of turns a stop may have left open, and tools' details and
  streamed output;
- the chat records (the workspace registry: a row per chat, and one for its
  windows, active chat and revision), how a window arranges each chat it holds
  (`chat_views`), the schedules with their runs, scheduled messages and
  usage-limit resumes;
- the pull request record: a row per pull request, with who opened it, its
  state as last read, the watch an agent asked for and the news its chat was
  not told yet;
- the worktree records: the branches BuildDog made for worktrees, and each
  worktree pool's record.

The data folder keeps no copy of another machine's chat. A window keeps its
own: each such chat's last ten turns as it last saw them, in its own storage
(IndexedDB, outside the data folder), drawn read only while that machine is
not connected (`docs/conversations.md`, "Following from another desktop").

A paired machine's token is kept sealed by the platform's cipher.

A person's projects are files too, a folder each: `projects/<slug>/project.json`
holds the project's name, glyph, colour, folders and the id of its one chat. The
chat itself is in the database like any other. The slug comes from the first
name and does not change when the project is renamed. A project's picture is
beside its record, as `picture-<name>.png`: a small copy, which goes when
another takes its place. Deleting a project
deletes that folder and its chat, and never the folders of code it names.

What people or agent CLIs open by path stays a file: pictures (a first
message's are in `conversation-first-messages/`), plans, handoff notes, CLI
configs, skills and plugins. So do settings, secrets, logs, caches that can be
rebuilt, and what is read before the database opens or by another process
(`format.json`, `run/`, the MCP bridge's info files).

The driver is `node:sqlite`, built into Node from 22.13, so no build carries a
native module for it. Queries run on worker threads: one writer and a small
pool of readers, so a slow disk delays writes without holding up the server.

Deleting chats makes the file smaller, though not at once: two minutes after a
start or a deletion the server looks for free space inside it and, from 16 MB
up, gives it back to the disk a few pages at a time between other writes,
keeping about 4 MB for new records (`src/server/db/free-space.ts`).

## How it is kept safe

- **WAL, always.** The database runs in write-ahead-logging mode with
  `synchronous = NORMAL`: an app crash loses nothing committed, and a power cut
  can lose the last moments but never leaves half a record. A folder whose file
  system cannot hold a WAL database (a network drive or share) is refused at
  start, saying to pick a data folder on a local disk (`--data-dir`, or
  `BUILDDOG_USER_DATA_DIR`).
- **Damage is never read as empty.** A database that is damaged, or is not a
  SQLite file, stops the start with its path and what to do: quit, move the
  file and its `-wal` and `-shm` files out of the folder, and start again with
  an empty one.
- **Migrations.** The layout is a numbered list (`src/server/db/migrations.ts`),
  each run in its own transaction at open and recorded, so a start a crash cut
  short carries on after the last one that finished. Each makes or drops
  tables; none converts records. A database a newer BuildDog migrated is
  refused rather than written on.

## Chat history

Each agent of a chat has one log in the database, named by its chat's path in
the project's store (`<store>/<chat>/<agent>`): its events by sequence number,
a merged run of streamed text as one row, and its commands' receipts, each
command one transaction. The chat list's row for each log and the search index
(full text, by trigram, without accents or apostrophes, over what people said and
agents replied, whole chats included) are folded from its events and kept beside them. The index holds
each message folded as a search is. When an update makes the index again, the server fills it in the
background after it has started, the newest messages first, and a search reads the ones still missing
themselves (`src/server/db/chat-search.ts`). A chat moved to
another project has its rows renamed with its folder. Pictures, plans and
handoff notes stay files in the chat's folder.

## Chat records and schedules

Each chat record is a row of its own (`chats`), in the registry's order, and
the rest of the registry (its revision, its windows, the active chat, the
chats removed) is one row beside them (`chat_registry`). A change writes the
rows it changed in one transaction, as soon as it is made: a settle, a snooze
or a visit is committed before the change is answered, with no write delay,
so a quit a moment later keeps it. The schedules with their runs, the
scheduled messages and the usage-limit resumes are each kept whole as one row
(`store_records`), each change one transaction. The uninstaller's command line
(`--remove-integrations`) reads the chat records' folders from the database,
read-only.

A window holds chats by their address (`<environmentId>:<chatId>`,
`src/shared/chat-views.ts`), not by record: each chat a window shows has a row
in `chat_views` with its layout, its pane tabs and its modules' state, and the
windows and the active chat name those rows. The pane tabs are saved with the
layout. Whether a tab floats or is popped out is not saved, nor is what an
agent pointed at in a diff. A terminal tab that is read back shows its shell if
it still runs, and never starts one by itself. A chat of a machine that has not
said its id yet is held under a waiting key (`waiting:<route>|<chatId>`) and
moves to its address when that machine is listed with an id. Forgetting a
machine in Settings (an SSH machine forgotten, a paired desktop revoked) takes
its chats out of the windows; a machine that only drops out of the list keeps
them, and so does a WSL distribution turned off, whose chats are there again
when it is turned back on. What this computer keeps of a machine's chats (the
windows' drafts, pending sends and how each conversation was left, the
last-known list and the chats' snapshots) goes only with those gestures, in
every window, and is not written again until the machine answers a list asked
for after it was removed (`src/renderer/src/studio/environmentOwnedData.ts`).

No record here stands for a chat another machine holds: an SSH machine's or a
WSL distribution's chat is that machine's, read from its own BuildDog. A WSL
chat whose agents all run in a terminal is this computer's, its terminals run
through `wsl.exe`, and its record names the distribution only as where they
run (`hostId`).

## Pull requests and worktrees

The pull request record is a row per pull request (`pull_requests`). A change
writes only the rows it changed.

The branches BuildDog made for worktrees, which the agent worktree cleanup may
delete, are a row each (`worktree_branches`), numbered in the order they were
recorded. Each worktree pool's record is a row (`pool_records`), written whole
in one transaction; a slot's step in progress is committed before the git
step it names starts, so a start after a crash knows what was cut short. The
pool settings stay a file (`worktree-pool/settings.json`), and so does each
pool's lock, `.pool.lock` in its slot folder: another BuildDog sharing the slots
(another data folder, profile or machine) must see it, and it never opens
this database.

## Moving a chat, and what a start clears away

Moving a chat to another project renames its history's rows to the new
project's store and notes the move (`chat_moves`) in one transaction, then
moves its store folder, then writes its record; the note goes once the record
is committed. A start that finds a note brings the rows and the folder to the
project the chat's record names, so a crash at any step never leaves the
history in one project and the chat in another.

Once per start, in the background, the server removes what nothing in its data
folder points at any more: picture folders of first messages no row names, and
terminal snapshots a stop left half-written more than an hour ago. It never
looks in the project stores in the home folder: those are shared with every
other data folder on the machine.

## A folder an older build wrote

`<data>/format.json` says which format the folder is in
(`src/server/environment/data-format.ts`; this build's is 11). Nothing converts
a folder from one format to the next. At start:

- **This format:** the start goes on.
- **A newer format:** a server refuses to start, saying which build wrote the
  data, and nothing in the folder moves. Update that server. An older SSH or
  WSL server never writes on, or sets aside, what a newer one wrote.
- **An older format, or a format file whose content does not parse:** the folder is set aside
  whole, moved to a folder beside it named for the day,
  `<data>-set-aside-YYYY-MM-DD` (`-2`, `-3` when that day's is taken), and
  BuildDog starts with an empty one. Nothing is deleted. The diagnostics log
  says where it went; no window shows a notice about it.
- **A format file that cannot be read** (no permission, a disk error): the
  start is refused, naming the file, and nothing moves.
- **No format:** a fresh folder, or one a person or a harness put settings in
  before its first start; its format is written and its files kept. Every
  build since the database writes a format, so it is never an older build's
  data.

The move is renames on one file system, made while the run lock is held and
before anything reads the folder. A note in the folder (`set-aside.json`)
names where its entries go before the first one moves, and goes once the
fresh `format.json` is written: a start a crash cut short finishes the move
into the same folder, so no start runs on part of an old folder and part of a
new one.

What moves:

- **A server (SSH, WSL, standalone):** everything in its data folder except
  `run/` (the run lock, sockets, the key file), `tmp/`, and the logs folder
  when it sits inside.
- **The desktop:** its data folder is Electron's `userData`, which also holds
  Chromium's profile (`Local State`, `SingletonLock`, its storage), open while
  the app runs. Only BuildDog's own entries move, each named in
  `DESKTOP_STUDIO_ENTRIES` (`data-format.ts`). Chromium's profile stays, and
  so do `run/`, the caches BuildDog rebuilds, the installed app's update
  state, and what it installed into this computer's agent CLIs
  (`integration-ledger.json`, `tailnet-shares.json`, `tool-bin/`,
  `shell-integration/`, `agent-integration/`, `terminal-startup/`), which the
  fresh app could not take out again if they were set aside (`DESKTOP_LEFT_IN_PLACE`). A test
  holds every entry the code writes under `userData` to one of the two
  lists. The desktop's
  shell does this first thing, before any of its services reads `userData`;
  the desktop's server only checks the format. A folder the shell cannot set
  aside (its run lock not taken, a rename refused) or that a newer build
  wrote stops the app before anything is built over it: a box says why,
  offers the log, and the app quits.

Everything that was in the database starts empty: chats and their history,
schedules, the worktree pool's settings, paired phones and machines (they pair again), the GitHub sign-in,
and this BuildDog's environment id, which is made anew. A window's own
settings (kept in Chromium's storage) stay.

To go back to the older build, quit BuildDog (or stop the server), move
BuildDog's entries in the data folder out (on the desktop, only those the
fresh start wrote: Chromium's and the ones left in place stay), move the
set-aside folder's entries back into the data folder, and start the older
build. An entry a start a crash cut short moved twice is in the set-aside
folder as `<name>.2` (`.3` and so on): the one without a number is the older
one.

## The folders' names

BuildDog's folders carry its name:

| Folder                                                                                                                  | macOS                                    | Windows                   | Linux                |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------- | -------------------- |
| The desktop's data folder (`userData`)                                                                                  | `~/Library/Application Support/BuildDog` | `%APPDATA%\BuildDog`      | `~/.config/builddog` |
| A parallel development profile (`scripts/dev.js`)                                                                       | `builddog-dev-<port>` beside it          | the same                  | the same             |
| The folder in the home: the launcher, extensions, keys, chats without a project, the workspace stores, the managed Node | `~/.builddog`                            | `%USERPROFILE%\.builddog` | `~/.builddog`        |
| The managed Node and its shims                                                                                          | in `~/.builddog`                         | `%LOCALAPPDATA%\BuildDog` | in `~/.builddog`     |

The names are in `src/shared/data-folder-names.ts`. The entry points `userData`
at its folder before anything opens a file there: before `userData` is read,
before the single-instance lock (which Electron keys on `userData`), and before
any service starts (`src/main/user-data-at-start.ts`). Nothing moves, reads or
recognises a folder that an older build named differently.

The folder in a home is `<home>/.builddog` for every process, on this machine,
on a WSL distribution and on an SSH machine (`src/main/studio-home.ts`). A
server's data folder on a remote machine is
`~/.local/share/builddog`, and its logs are in `~/.local/state/builddog`.

The one exception to the rule above is on a WSL distribution or an SSH machine.
No move at start was ever made there, so one that was set up before the rename
still has `~/.local/share/sprintengine-studio`, `~/.local/state/sprintengine-studio`
and `~/.sprintengine`. Each script that starts or installs the server there
moves those folders to their new names first, and leaves a link at each old
path (`renamedFolderMoveLines` in `src/main/hosts/remote-install.ts`). Without
it, such a machine looked as if it had never been set up: its Node was
downloaded again and its server's data was not found.

Where BuildDog writes its own entry into another tool's config (the MCP
server, the agent-state hooks), it names the launcher in the new folder.
