# The home machine

How the person's settings stay the same on all of their desktops. The decision
and its reasons are in `docs/decisions/0003-one-home-machine-for-settings.md`.

## What is synced

Every synced thing is an **item**: an id and some content. A checksum of the
content says whether two copies are the same.

| Item id                       | Content                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| `setup/<runtime>/<path>`      | One file of an agent runtime's setup, as `readSetup` lists them                         |
| `name/<machine>`              | The name, kind and colour that the person gave a machine                                |
| `layout/<id>`                 | One saved layout template                                                               |
| `preference/<field>`          | One of the person's settings that `shared/person-settings.ts` marks as `person`         |

An item is a single file or a single field, so two machines that change
different files, or different preferences, never conflict.

A machine whose agents use the person's own global folders has no `setup/`
items. It still syncs the rest. Full paths in the home folder are rewritten for
the machine that takes them, and the checksum is taken over the rewritten form,
as `setupChecksum` does today, so the same file has the same checksum on two
machines whose home folders differ.

## The rule

The home machine keeps no record of the others. Its state is what is on it.

Each other desktop keeps, for each item, the checksum that it and the home
machine last agreed on. This is the item's **base**. On a sync it compares
three checksums: its own, the base, and the home machine's. A missing item
counts as a value like any other, so a delete travels as a change does.

| Own copy          | Home machine's copy | What happens                                                      |
| ----------------- | ------------------- | ----------------------------------------------------------------- |
| same as home      | same as own         | The base becomes that checksum.                                   |
| same as base      | changed             | Take the home machine's.                                          |
| changed           | same as base        | Send its own, naming the base.                                    |
| changed           | changed             | Keep a backup of its own, then take the home machine's.           |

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

## When it runs

A desktop syncs with the home machine when it starts, each time the mesh finds
the home machine reachable, just after a synced setting changes on it, before
it launches an agent (without holding the launch up), and once a day. The home
machine tells each desktop that it can reach that something changed, and that
desktop then syncs. The message carries no content. One sync runs at a time,
and one that is asked for meanwhile runs after it.

The desktop always makes the request, so it has to be paired to reach the home
machine. Only a pairing that is the owner's own may read or send.

## Which machine is home

The choice is one record, `{ environmentId, name, chosenAt }`, or none. Each
desktop keeps it and trades it with the owner's other desktops when it is
chosen and each time that the mesh reaches one. The later choice wins, and a
choice made here is always later than the one that it replaces. This is the one
place that a clock decides anything, and it changes only when a person chooses.

While no machine is chosen, nothing syncs.

A desktop can be set to keep its own settings. It then neither sends nor takes.
The home machine cannot be set that way.

## What the person sees

Settings ▸ Machines says which machine is home and lets the person choose
another. It says, for this desktop and for each paired one, whether it is up to
date, or what is waiting and why. A sync that wrote over something says so once
in a toast, which opens the backup folder. There are no questions to answer.
The phone shows the same and can choose the home machine.

## What this replaces

- The version histories, the "which one do you want to keep?" questions and the
  compare window of agent sync, with its fallback for single instruction files.
- The clock times and tombstones of the machine names and layout templates.

The push of the person's settings from a desktop to its own WSL distributions,
SSH machines and containers stays as it is. It carries on what the desktop took
from the home machine.
