# How BuildDog fits together: servers, clients and extensions

This document describes the target architecture: the shape that BuildDog is
built towards. It is the summary of every decision record in force in
`docs/decisions/`, and each rule below names its record. It does not describe
how far the code has got. A gap between the code and this document is work
to do, and it belongs on the task board.

Read it before you change anything that crosses a machine, such as chats,
extensions, pairing, the phone or the web client. Rewrite it in the same change
that accepts or supersedes a record.

## What BuildDog is

BuildDog is one app that runs across all of a person's machines. A window, a
browser tab or the phone connects to each machine's server and shows
everything as if it were one computer: every chat and every extension, from
every machine. Servers do not know about each other, but for the person's
settings. The client does the joining. (Records 0001 and 0003.)

A chat can continue on another machine. The client carries that too: it reads
the chat and its work from one server and hands them to the other
(`docs/compatibility.md`, `chat-transfer`).

## The pieces

```mermaid
flowchart LR
  subgraph desk["A desktop (mac-mini)"]
    srv["Desktop server<br/>chats, agents, extensions"]
    wsl["WSL or SSH server<br/>chats, agents, extensions"]
    box["Chat container server"]
  end
  subgraph air["Another desktop (dev-macbook-air)"]
    srv2["Desktop server<br/>chats, agents, extensions"]
  end
  win["A desktop window<br/>(client)"]
  phone["Phone<br/>(client)"]
  tab["Browser tab<br/>(client)"]

  win -- "local or tailnet" --> srv
  win -- "local or tailnet" --> srv2
  win -- "wsl: or ssh:, or relay" --> wsl
  win -- "relay" --> box
  phone -- "tailnet" --> srv
  phone -- "tailnet" --> srv2
  phone -- "relay" --> wsl
  tab -- "web listener" --> srv
  srv -. "carries relay sockets" .-> wsl
  srv -. "carries relay sockets" .-> box
```

Every client reaches every server that belongs to its person, and draws them
as one app. The solid arrows are connections that a client opens. The dotted
arrows are the only way in which one server carries another's traffic: a
desktop carries a paired device's socket to its own WSL distributions, SSH
machines and chat containers. It does not read what it carries. (Record 0001.)
Beside that, a desktop holds an owner connection of its own to each of those
servers, on which it hands them the person's settings ("Settings that belong
to the person", below). A desktop's server also asks one other server for
something: the home machine's, for the person's settings. (Record 0003.)

**A server** runs on every machine that BuildDog works on: inside the desktop
app, inside each WSL distribution, on each SSH machine, in each chat
container, and as a standalone `studio-server serve`. A server owns its
machine's data and agents: chats and their logs, the agent CLIs, files and
git, worktrees, pairing and permissions, and the extensions that are installed
there. It draws nothing. (`docs/design/studio-server.md`, section 1.1.)

**A client** draws. A desktop window, a browser tab and the phone are clients.
Each one holds a connection to every server that it reaches, builds every
view from what those servers send, and keeps its own preferences, such as
filters and what it showed last. (Record 0001.)

## How a client reaches a machine

A client names each way to a server as a route
(`packages/studio-protocol/src/environment.ts`):

| Route                  | What it reaches                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `local`                | This machine's own server.                                                                             |
| `wsl:<distro>`         | The server inside a WSL distribution of this PC.                                                       |
| `tailnet:<pairing>`    | A desktop that is paired over Tailscale, at `/tailnet/v1/studio`, with the pairing's token and scopes. |
| `ssh:<machine>`        | The server on an SSH machine that this client saved.                                                   |
| `relay:<pairing>.<id>` | A WSL distribution, an SSH machine or a container of a paired desktop, carried by that desktop.        |

The server checks the pairing's grant on every call. A device is carried
further than the desktop only when it is the owner's own device on that
desktop. (`docs/conversations.md`, "Trust boundaries".)

## Records live on one server

Every record stays on the server where it was made: a chat, its log, a task,
an extension's data. Another machine reads it from that server while it shows
it, and keeps no record of its own. That is why no chat record names another
machine (`AGENTS.md`). A client sends every change back to the record's
server, and that server's agents do the work. A client may keep a small cache
of what it last saw, so that it can draw it while that machine is away.
(Record 0001.)

A project is the one place where a server keeps a list of chats on other
machines. Its agent may start a thread there, and has to hear how it ends with
nobody's window open. So the project's own record names those threads, by
address, with the last that was heard of each. The thread itself is an ordinary
chat on its machine, whose server knows nothing of the project. The project's
server is then a client of that machine like any other: it takes the same
route, asks with the same calls, and follows the chat by the same stream as a
window does. (`docs/design/project-agents.md`, section 10.)

## Settings that belong to the person

A window's Settings writes to the desktop's own server. Some of those settings
are the person's, not the machine's, and the server where a chat runs reads
them: whether a chat compacts by itself, the branch prefix, the permission
level that each CLI defaults to, the models that the person added to a CLI,
model-written titles and the writing style, the usage-limit resume switch, the
Settled chats settings, dictation and which setup the agents read. So the
desktop's server hands them to each server that it owns, which is each WSL
distribution, each SSH machine and each chat container. It does so when one of
them connects, and again whenever one of the settings changes. That server
takes them as its own, in place of what it held. A WSL distribution is also
handed its own entry from Settings ▸ Machines, which is the command that runs
each CLI there and the environment that every launch there exports.

The person's other desktops keep the same settings through **the home
machine**, which is the one desktop that the person chose. (Record 0003.) Its
copy counts. Every other desktop sends it what changed there and takes the
rest: the agents' setups, the names of machines, the saved layouts and the
preferences above, except for which setup the agents read and the last agent used. Where both changed
the same thing, the home machine wins, and the other desktop keeps a backup.
Two desktops that are not the home machine trade only the choice of which
machine is home. While it is away, a desktop works from its own copy and its
changes wait. Until the person chooses one, nothing syncs.
`docs/design/home-machine.md` describes the rule and the wire.

The home machine is also where a new dog bot, one of the person's long-lived
agents, is made. (Record 0004.) The client asks that desktop itself, as it asks
any other, so no server is involved but the home machine's own. A dog bot stays
on the desktop where it was made, and the client joins every desktop's into one
list. While no home machine is chosen, a new one is made on the window's own
desktop, or on the one that the phone is looking at. While the home machine
can't be reached, none is made. When the person allows it, that desktop also
lets its dog bots work with the chats on every machine that it reaches. It runs
those tools itself and holds their limits. (Record 0005.)
`docs/design/long-lived-agents.md` describes them.

`src/shared/person-settings.ts` is the one list of which settings travel and
which stay on their machine, and the type check fails for a launch setting
that it does not name. `docs/launch-settings-ownership.md` describes how the
push works.

## Extensions

An extension is installed on a server, and it belongs to that server as a chat
does. Its worker, its storage and its tools for agents live there, beside the
agents that use them. One machine may have an extension that another does
not. A worker never reaches another machine.
(`packages/extension-sdk/guide/start.md`, "Where it runs, and who draws it".)

An extension draws in one of two ways:

- **A surface.** The worker sends a layout and a block of data, and the client
  draws them with its own controls. No extension code runs in the client. The
  server keeps each viewer's own state under `/view`.
  (`docs/design/extension-surfaces.md`.)
- **A frame** (`"ui": "html"`). This is code in a sandboxed frame in the client.
  It talks only to its own worker and has no network.

**A client shows one door for each extension, merged from every machine that
has it.** (Record 0002.)

- The client keeps one surface session for each server that has the
  extension, and a layer over them draws one door.
- The extension declares in `extension.json` which lists are joined and which
  values are added up. Every joined item is drawn against its own server's data
  and goes back to its own server when it is pressed.
- The door's sidebar joins every machine's rows, with each machine's rows
  together under its name. The extension declares which rows belong to the
  whole door, and the client keeps every server on the row that the person
  chose.
- A row, an action or a setting that belongs to the whole door is sent to
  every server, and each server acts on its own records only.
- A door that declares nothing is still one door. Choosing a machine's row
  draws that machine's surface.
- A frame door cannot be merged, so it is one door for each machine. The
  exception is a frame door whose worker sets its sidebar list
  (`"sidebarFromWorker": true` and `studio.setDoorNav`). Each server keeps
  that list and sends it to the clients that follow it, and the client joins
  the lists into one door (`packages/surface-reader/src/frame-door.ts`).
  Choosing a row draws the frame of the row's server, "New …" goes to the
  lead server, and the client owns the chosen row.
