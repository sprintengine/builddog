# The home machine

How the person's settings stay the same on all of their desktops. The decision
and its reasons are in `docs/decisions/0003-one-home-machine-for-settings.md`.

## What is synced

Every synced thing is an **item**: an id and some content. A checksum of the
content says whether two copies are the same.

| Item id                  | Content                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| `setup/<runtime>/<path>` | One file of an agent runtime's setup, from the list in `src/server/agent-sync/runtime-setups.ts` |
| `name/<machine>`         | The name, kind and colour that the person gave a machine                                         |
| `layout/<id>`            | One saved layout template                                                                        |
| `preference/<field>`     | One of the person's settings that `shared/person-settings.ts` marks as `person`                  |

An item is a single file or a single field, so two machines that change
different files, or different preferences, never conflict.

A login file, a token, a history or a cache is never an item. A setup can
still hold the keys of MCP servers, where the person wrote them into a setup
file themselves, which is why only the owner's own connections read or send.
The values that BuildDog keeps sealed for an MCP server or an agent are in no
item, and neither is the record of those servers and agents.

Full paths in the home folder are rewritten for the machine that takes them,
and the checksum is taken over the rewritten form, so the same file has the
same checksum on two machines whose home folders differ.

A file that may be run on the machine that sends it may be run where it
arrives. Windows does not record that, so a Windows desktop says it of each
file that starts with `#!`. The checksum leaves it out, so a `chmod` on its own
does not sync: it travels when that machine next sends an edit of the file. A file that may
already be run on the machine that takes it stays that way.

The temporary file that a server leaves behind when it is killed during a write
is never an item.

A preference that is at its default counts as missing. A desktop where nothing
was ever chosen therefore has nothing to say about it, and a preference that is
put back to its default travels as a delete.

Which setup the agents read (BuildDog's own folders or the person's global
ones) is not synced, though a desktop does hand it to the servers that it owns.
A desktop in global mode shares no setup files, so one desktop's choice would
silently stop, or start, the sync of every other one's agents.

The last agent used (`lastSelectedCli`) is not synced either, though a desktop
hands it to its own servers too. It changes with every use, so two desktops in
use would clash over it all day, and the backups of those clashes would push out
the ones that matter. It can also name an agent that the other desktop lacks.

The server keeps the titles setting, the writing style and Settled chats. A
window shows what its server holds (`personSettings.held` and the push
`personSettings.changed`), and it sends the server a copy of its own only when
the server has none. So an old copy in a second window or in a browser tab
cannot undo what a sync brought.

## What a machine covers

Something that a machine does not sync must never look as if it was deleted
there. So the home machine's list carries its **groups** beside its items: the
starts of ids that it covers, such as `setup/codex/` or `name/`. An item that
either side does not cover is left alone on both, and it keeps its base for the
day that it is covered again.

- A machine whose agents use the person's own global folders covers no
  `setup/` group. It still syncs the rest.
- A setup that is past the size limits (8 MB or 4000 files) is a group that is
  marked `tooLarge`. None of its files travel, and the desktop says so. A
  desktop that joins can push the home machine's setup past the limits, because
  the two setups are put together there. Nothing is lost: that setup stops
  syncing, and the desktops say that it is too large on the home machine, until
  the person removes something from it.
- A group names the paths that the machine keeps to itself (`apart`): a
  symbolic link, a skill that BuildDog copied in, and a file or a folder that
  could not be read just now. A file that is only unreadable is not a delete.
- A machine does not cover `name/` until it knows its own name on the tailnet,
  because the names are kept by it.

## The rule

The home machine keeps no record of the others. Its state is what is on it.

Each other desktop keeps, for each item, the checksum that it and the home
machine last agreed on. This is the item's **base**. It is two checksums, the
one that each side read the item back with, because a machine can write a file
in its own way: a settings file keeps the parts that belong to that machine.
They are nearly always equal. On a sync it compares
three checksums: its own, the base, and the home machine's. A missing item
counts as a value like any other, so a delete travels as a change does.

| Own copy     | Home machine's copy | What happens                                            |
| ------------ | ------------------- | ------------------------------------------------------- |
| same as home | same as own         | The base becomes the two checksums.                     |
| same as base | changed             | Take the home machine's.                                |
| changed      | same as base        | Send its own, naming the base.                          |
| changed      | changed             | Keep a backup of its own, then take the home machine's. |

The home machine accepts a sent item only if its own copy still has the
checksum that the sender named. Otherwise it answers with what it has now, and
the sender treats the item as changed on both sides. That is the whole of the
protection against two desktops sending at once.

**With no base** (a desktop that joins, or a home machine that was just
chosen), an item that only one side has is kept and given to the other, and an
item that differs is the "changed, changed" row. So nothing is deleted at a
first meeting, and whatever is written over has a backup. Choosing another home
machine clears every base.

A take that stops part way must not look like an edit. The base is written only
after the content is, and an item whose own copy already matches the home
machine's needs no work, so running the sync again finishes it.

## What a sync deletes

Whatever a sync deletes is copied to the backup folder first, on the machine
that deletes it, which can be the home machine. A file that cannot be copied is
not deleted. Nobody disagreed about a delete, so it is not told in a toast.

A setup of which one side has no files at all, while the bases have some, was
emptied and not deleted file by file. A new install does that, and so does
removing the unused folder while the agents use the global setup. The bases of
that setup are dropped, so the empty side joins again and gets its files back
from the other one, whichever of the two is the home machine. The cost is that
deleting all of a setup's files at once does not travel: all of them come back.

The backup folder is `home-machine-replaced` in the data folder. It holds a
folder for each sync that wrote over or deleted something. One that holds only
deletes has a name that ends in `-deleted`. The last ten of each kind are kept, so
everyday deletes never push out the backup of an edit that was replaced.

## Names that differ only in case

`skills/Review/SKILL.md` and `skills/review/SKILL.md` are two items, and one
file on the disk of most Macs and Windows PCs. So a machine does not write a new
setup file while it lists another one whose name differs only in case. The item
waits as `cannot_write`, on the side that could not write it, with a message
that names both files, so that the person can rename one. A file that is only
renamed in case still travels, because its old name is deleted by the same sync.
A skill folder that is renamed only in case can wait on a Mac where the old
folder can't be removed, and the message says what to do.

## When it runs

A desktop syncs with the home machine when it starts, each time the mesh finds
the home machine reachable, just after a synced setting changes on it, before
it launches an agent (without holding the launch up), and once a day. The home
machine tells each desktop that it can reach that something changed, and that
desktop then syncs. The message carries no content. One sync runs at a time,
and one that is asked for meanwhile runs after it. It also runs again when
something here was edited while it ran.

The desktop always makes the request, so it has to be paired to reach the home
machine. Only a pairing that is the owner's own may read or send.

## Which machine is home

The choice is one record, `{ environmentId, name, chosenAt }`, or none. Each
desktop keeps it and trades it with the owner's other desktops when it is
chosen and each time that the mesh reaches one. The later choice wins, and a
choice made here is always later than the one that it replaces. This is the one
place that a clock decides anything, and it changes only when a person chooses.

While no machine is chosen, nothing syncs.

New dog bots are made on the home machine too
(`docs/decisions/0004-new-dog-bots-live-on-the-home-machine.md`). They are not
settings and are no item of the sync. A client reads which machine is home and
asks that desktop itself, so a desktop that keeps its own settings makes its
new ones there as well. Choosing another home machine moves none of them.

A desktop can be set to keep its own settings. It then neither sends nor takes.
The home machine cannot be set that way.

## What the person sees

Something can wait for one of these reasons (`HomeMachineWaitingReason`):

- `away`: the home machine did not answer, or its answer could not be read. It
  carries no message then, and the details are in the log. With a message, a
  managed policy on this desktop or on the home machine forbids the sync.
- `needs_update`: the home machine answers, but its BuildDog has no
  `home-machine` capability.
- `not_paired`: this desktop has no pairing of the owner's own to it.
- `too_large`: a setup is past the limits, here or on the home machine.
- `cannot_write`: an item could not be written, here or on the home machine,
  with why.

Settings ▸ Machines says which machine is home and lets the person choose
another. It says, for this desktop and for each paired one, whether it is up to
date, or what is waiting and why. A sync that wrote over something says so once
in a toast, which opens the backup folder. One that no window was open to hear is
held until one is, joined with any others, and the log names every file and the
folder. There are no questions to answer.
The phone shows the same and can choose the home machine.

A managed policy can switch the home machine off (`limits.homeMachine.enabled`
in [managed-policy.md](../managed-policy.md)). The managed desktop then syncs
nothing, refuses every `homeMachine.*` method but `homeMachine.state`, and keeps
the choice. Its state carries `notAllowed`, which Settings and the phone show in
place of the controls. Another desktop whose home machine is the managed one
reads that from the policy in its welcome, and says so under `away`.

## What this replaces

- The version histories, the "which one do you want to keep?" questions and the
  compare window of agent sync, with its fallback for single instruction files.
- The clock times and tombstones of the machine names and layout templates.

The push of the person's settings from a desktop to its own WSL distributions,
SSH machines and containers stays as it is. It carries on what the desktop took
from the home machine.
