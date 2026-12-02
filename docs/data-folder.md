# The data folder and its database

Each BuildDog server keeps its records in its data folder: the desktop's own
server, each WSL distribution's, each SSH machine's, each standalone server and
each profile (`data-<profileId>`) has its own. Only the server that holds the
folder's run lock (`run/studio.lock`) opens it, so there is one writer.

## What is in the database

`<data>/studio.sqlite` (with `studio.sqlite-wal` and `studio.sqlite-shm` beside
it while the server runs) holds the records that moved out of files. Its code is
in `src/server/db/`.

| Since format | Records                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2            | a launched chat's first message, the "always allow" approval rules, the launch notices, the prompts a person sent each terminal agent                                                |
| 3            | the devices paired with this BuildDog and the machines it is paired with, browser sessions, embeds, linked local servers, apps' toolsets, file views, extension approvals            |
| 4            | chat history: each chat's events and command receipts, the chat list's rows, search, the list of turns a stop may have left open, and tools' details and streamed output             |
| 5            | the chat records (the workspace registry: a row per chat, and one for its windows, active chat and revision), the schedules with their runs, scheduled messages, usage-limit resumes |
| 6            | the pull request record: a row per pull request, with who opened it, its state as last read, the watch an agent asked for and the news its chat was not told yet                     |
| 7            | the worktree records: the branches BuildDog made for worktrees, and each worktree pool's record                                                                                      |
| 8            | the hand-over's adoption ledger: what a machine kept from a desktop's hand-over, a row per record, under which digest                                                                |
| 9            | how a window arranges each chat it holds (`chat_views`): its layout, pane tabs and module state, by the chat's address, out of the chat records                                      |
| 10           | where each chat a record of this desktop stood for went (`converted_chats`), once those records are deleted: no copy of another machine's chat is kept                               |

The data folder keeps no copy of another machine's chat. A window keeps its
own: each such chat's last ten turns as it last saw them, in its own storage
(IndexedDB, outside the data folder), drawn read only while that machine is
not connected (`docs/conversations.md`, "Following from another desktop").

A paired machine's token is kept sealed by the platform's cipher, as its file
kept it; an old file that still held one in plaintext is not imported, and
that machine is paired again. A device revoked before the upgrade is not in
its file and so not in the database either.

What people or agent CLIs open by path stays a file: pictures (a first
message's are in `conversation-first-messages/`), plans, handoff notes, CLI
configs, skills and plugins. So do settings, secrets, logs, caches that can be
rebuilt, and what is read before the database opens or by another process
(`format.json`, `run/`, the MCP bridge's info files).

The driver is `node:sqlite`, built into Node from 22.13, so no build carries a
native module for it. Queries run on worker threads: one writer and a small
pool of readers, so a slow disk delays writes without holding up the server.

## How it is kept safe

- **WAL, always.** The database runs in write-ahead-logging mode with
  `synchronous = NORMAL`: an app crash loses nothing committed, and a power cut
  can lose the last moments but never leaves half a record. A folder whose file
  system cannot hold a WAL database (a network drive or share) is refused at
  start, saying to pick a data folder on a local disk (`--data-dir`, or
  `SPRINTENGINE_USER_DATA_DIR`).
- **Damage is never read as empty.** A database that is damaged, or is not a
  SQLite file, stops the start with its path and what to do: quit, move the
  file and its `-wal` and `-shm` files out of the folder (or put back a copy),
  and start again.
- **Migrations.** The layout is a numbered list (`src/server/db/migrations.ts`),
  each run in its own transaction at open and recorded, so a start a crash cut
  short carries on after the last one that finished. A database a newer BuildDog
  migrated is refused rather than written on.
- **One copy.** Before a format step changes the database, BuildDog copies it to
  `database-copies/studio-before-format-<n>.sqlite` (`VACUUM INTO`). A step that
  fails, or that a crash cuts short, is put back from its copy before anything
  reads the data. One start may run several steps (a folder at format 5 goes
  to 9 in one start); once they have all worked, BuildDog keeps only the copy
  from before the first of them, the oldest this upgrade took, and removes the
  rest and any an earlier upgrade kept. That copy is taken before the first
  step opens the database, so it is the database exactly as the build before
  left it, and that build reads it. An upgrade a crash cuts short between
  steps names its first copy in `database-copies/upgrade.json`, so the start
  that finishes it keeps that one. A note a power cut left unreadable is never
  read as no upgrade: the oldest copy in the folder is kept instead, and the
  diagnostics log says so. The step that makes the database (format 2) has
  nothing to copy: the files it reads are the way back.

## Chat history

Each agent of a chat has one log, named as its transcript was
(`<store>/<chat>/<agent>`, the store being the project's): its events by
sequence number, a merged run of streamed text as one row, and its commands'
receipts, each command one transaction. The chat list's row for each log and
the search index (full text, by trigram, over what people said and agents
replied, whole chats included) are folded from its events and kept beside
them. A chat moved to another project has its rows renamed with its folder.

The first start of format 4 opens at once. A chat's transcript from before
the database is imported the first time the chat is taken up (opened, listed,
searched, sent to), or by a background pass that goes through every chat a few
seconds after start, one at a time. A transcript is noted as being imported,
then written a batch of rows per transaction, so other chats' writes go on
meanwhile; the chat's log and the note that it was imported come with the last
batch. A stop part way leaves rows nothing reads and a pending note, and it is
imported whole next time, what it left removed first. One that fails is tried
again a minute later, not on every read. A chat begun after the upgrade has no
transcript; a file that turns up at its path later is noted and never read.
Its numbers
and its generation are kept, so a client that was following the chat before
the upgrade carries on from its cursor. A line a crash tore or that does not
read is skipped and counted. A tool's detail is imported the first time it is
expanded. Pictures, plans and handoff notes stay files in the chat's folder.

## Chat records and schedules

Each chat record is a row of its own (`chats`), in the registry's order, and
the rest of the registry (its revision, its windows, the active chat, the
chats removed) is one row beside them (`chat_registry`). A change writes the
rows it changed in one transaction, as soon as it is made: a settle, a snooze
or a visit is committed before the change is answered, with no write delay,
so a quit a moment later keeps it. The schedules with their runs, the
scheduled messages and the usage-limit resumes are each kept whole as one row
(`store_records`), written as their files were, each change one transaction.

At the first start of format 5 each of those files is imported once. One that
its store's own parser would not read (torn by a crash, hand-edited) is
skipped and counted, never brought in as an empty list, and the file stays as
it was. A registry file skipped that way reads as unreadable, as it did
before, not as a fresh folder. Records the registry's parser drops as
malformed are counted as skipped too. The uninstaller's command line (`--remove-integrations`)
reads the chat records' folders from the database, read-only, and from the old
file beside it.

## Pull requests

The pull request record is a row per pull request (`pull_requests`): who
opened it, its state as last read, the watch an agent asked for and the news
its chat was not told yet. A change writes only the rows it changed. At the
first start of format 6, `pull-requests/opened.json` is imported once; a
folder without one has the per-repository files of the rule before it
imported instead (only the pull requests a chat opened). A file that does not
read is skipped and counted, and every file stays as it was.

## Worktrees

The branches BuildDog made for worktrees, which the agent worktree cleanup may
delete, are a row each (`worktree_branches`), numbered in the order they were
recorded. Each worktree pool's record is a row (`pool_records`), written whole
in one transaction; a slot's step in progress is committed before the git
step it names starts, so a start after a crash knows what was cut short. The
pool settings stay a file (`worktree-pool/settings.json`), and so does each
pool's lock, `.pool.lock` in its slot folder: another BuildDog sharing the slots
(another data folder, profile or machine) must see it, and it never opens
this database. At the first start of format 7, `worktree-branches.json` and
each `worktree-pool/pool-<id>.json` are imported once; a file that does not
read is skipped and counted (that pool's slots are adopted as held on next
use), and every file stays as it was.

## Chat views

Since format 9 a window holds chats by their address (`<environmentId>:<chatId>`,
`src/shared/chat-views.ts`), not by record: each chat a window shows has a row
in `chat_views` with its layout, its pane tabs and its modules' state, and the
windows and the active chat name those rows. The records keep the chat itself
(its name, folder, agents and session ids). A chat of a machine that has not
said its id yet is held under a waiting key (`waiting:<route>|<chatId>`) and
moves to its address when that machine is listed with an id. Forgetting a
machine in Settings (an SSH machine forgotten, a paired desktop revoked) takes
its chats out of the windows; a machine that only drops out of the list keeps
them, and so does a WSL distribution turned off, whose chats are there again
when it is turned back on. The first start of format 9 makes these
rows from the records and windows that format 5 kept, in one transaction,
after the database is copied (see "How it is kept safe"); two records of one
chat get one row.

## Chats on other machines

Since format 10 this desktop keeps no record of a chat another machine holds.
Before it, an SSH machine's or a WSL distribution's chat had a copy here, and a
paired desktop's chat opened here could have an attached record. The first
start of format 10 deletes those records in one transaction, after the
database is copied, and leaves a row in `converted_chats` for each: the
machine's route, the chat's id there, its address when that machine has said
its id, and, for a record a hand-over has not delivered yet, the record
itself, which the hand-over sends from there. The chat's view stays where it
is, and drafts, view memory and links filed under the old record follow the
row to the chat.

A WSL chat whose agents all run in a terminal is the one kind that stays: its
terminals run on this computer through `wsl.exe`, so it becomes this
computer's chat, with the same id and every session id its resume reads. Its
view moves to this computer's address. The distribution keeps its own record
of it, untouched (its worktree stays held), and this desktop leaves that
distribution's row of the chat out of its list. A WSL chat with both terminal
and chat agents is split: the chat stays the distribution's, and its terminal
agents move into a new chat of this computer in the same folder, named
"<name> (terminals)", next to it in its window, with their tabs, which leave
the distribution's chat's view. The pull requests they opened (with their
watches and untold news), their held messages and their usage-limit resumes
move with them. The distribution's record keeps those agents too; its server
runs no terminals, so they do nothing there. What a planned hand-over had
already taken from a chat that stays here (or from a split's terminal
agents) comes back to it: its pull requests, its scheduled messages and held
words, with their pictures and files (copied back into
`held-message-pictures/handed-back-at-format-10/`), and its usage-limit
resumes. A
WSL chat from before its distribution held its chats, which now goes to the
distribution, takes its view there with it.

## Hand-over

What a machine's BuildDog kept from a desktop's hand-over, under which digest,
is a row per record (`adoptions`); a record about to be kept is marked
pending first, so a hand-over repeated after a crash is held, not reported as
already here. At the first start of format 8, `environment-adoptions.json` is
imported once; a file that does not read is skipped and counted, and stays as
it was. The parts a hand-over stages ahead of its chats stay files.

## Moving a chat, and what a start clears away

Moving a chat to another project renames its history's rows to the new
project's store and notes the move (`chat_moves`) in one transaction, then
moves its store folder, then writes its record; the note goes once the record
is committed. A start that finds a note brings the rows and the folder to the
project the chat's record names, so a crash at any step never leaves the
history in one project and the chat in another.

Once per start, in the background, the server removes what nothing in its data
folder points at any more: picture folders of first messages no row names,
terminal snapshots a stop left half-written more than an hour ago, and the
chat histories written out for a hand-over in an earlier run. A history a
planned hand-over still has to send is not among them: it moves into that
hand-over's own folder (`environment-migration/pending/`) when it is planned,
and stays there until the machine has taken it. A hand-over an earlier build
planned still names its histories in the exports folder: each start moves
them into that hand-over's folder before setting the rest aside. A planned
chat whose history is missing here is not let go: it stays planned, and the
diagnostics log says why. It never looks
in the project stores in the home folder: those are shared with every other
data folder on the machine.

## The first start of a new format

`<data>/format.json` says which format the folder is in
(`src/server/environment/data-format.ts`, and `docs/compatibility.md`). A
server refuses a folder in a newer format than it reads. The first start of a
build that moves a store runs its format step before any store is built: it
makes or migrates the database and imports that store's files, each file once
and in its own transaction, noted in the database's `imports` table. A record
that does not read (a torn line, a hand-edited file) is skipped, counted there
and in the diagnostics log.

The import never changes, moves or deletes the old files. After it, nothing
reads or writes them. They stay until a later release names the folders and
you remove them by hand.

## Going back to an older build

An older build is also what switching a nightly install to the stable channel
can install (the updater allows that one downgrade). A build from before a
format it does not read either refuses the folder (a BuildDog server) or, for a
desktop from before the database (format 2), runs on the files the upgrade
left behind: it cannot be told otherwise, since it was built before the
database. What it writes to those files is not read when the newer build
returns, because the newer build reads its database. So after such a
downgrade, either stay on the older build, or treat what you did there as
lost when you update again; the steps below are the same either way.

1. Quit BuildDog (or stop the server).
2. Move `studio.sqlite`, and any `studio.sqlite-wal` and `studio.sqlite-shm`
   beside it, out of the data folder.
3. Edit `format.json` to say the format the older build reads, for example
   `{"format":1,"writtenBy":"rollback"}`.
4. Start the older build. It runs on the files as they were at the upgrade.

What you did after the upgrade is in the database you moved aside. Put it back
(and `format.json` back to the newer format) before you start the newer build
again, and nothing is lost. Started without it, the newer build imports the
old files afresh.

### Going back with the kept copy

A build that reads an older format refuses a folder in a newer one. The copy
the last upgrade kept is the way back to the build that ran before it:

1. Quit BuildDog (or stop the server).
2. Look in `database-copies/`: it holds one copy,
   `studio-before-format-<n>.sqlite`. The `<n>` is the format the first step of
   the last upgrade brought the folder to, so the build before reads format
   `<n-1>`. A folder that went from format 5 to 10 in one start keeps
   `studio-before-format-6.sqlite`; one that went from 9 to 10 keeps
   `studio-before-format-10.sqlite`. If there is more than one (an upgrade that
   did not finish), use the lowest-numbered one, which `upgrade.json` names,
   and set the format to one below it.
3. Move `studio.sqlite`, and any `studio.sqlite-wal` and `studio.sqlite-shm`
   beside it, out of the data folder.
4. Copy `database-copies/studio-before-format-<n>.sqlite` into the data folder
   as `studio.sqlite`.
5. Edit `format.json` to say `<n-1>`, for example
   `{"format":5,"writtenBy":"rollback"}` for `studio-before-format-6.sqlite`.
6. Start the older build. It runs on the database as it was at the upgrade.

What you did after the upgrade is in the database you moved aside. Put it back
(and `format.json` back to the newer format) before you start the newer build
again, and nothing is lost. Started on the restored copy instead, the newer
build converts it again.

Going back from format 10 with `studio-before-format-10.sqlite` brings back
the records the step deleted, as they were, and nothing on a distribution
changed. One thing outside the database is not put back: the hand-over
journal (`environment-migration.json`) keeps the change the step made to it,
taking a WSL terminal chat it kept here (and what was planned with it) off a
planned hand-over. So what the step gave back to such a chat (a pull
request, a scheduled message or held words, a usage-limit resume) is in
neither place after going back: the restored database is from before it
came back, and the journal no longer plans it. Its copy is still in the
hand-over's folder (`environment-migration/pending/` until that hand-over is
done, then `environment-migration/delivered/`), for putting back by hand,
and a message's pictures and files stay in
`held-message-pictures/handed-back-at-format-10/`.

A desktop also updates the BuildDog server on each SSH machine and WSL
distribution it reaches, and that server upgrades its own data folder. Going
back with the desktop means going back on each of those too: stop the
machine's server, and restore its data folder the same way, from its own
`database-copies/`. An older desktop attached to a newer machine's server
lists none of that machine's chats, because the two no longer share a way to
keep their windows in step (the newer one offers `workspace-sync-views`, the
older asks for `workspace-sync`).
