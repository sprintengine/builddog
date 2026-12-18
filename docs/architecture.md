# How BuildDog fits together: servers, clients and extensions

Read this before you change anything that crosses a machine: chats, extensions,
pairing, the phone or the web client. It says what each piece is, which piece
holds what, and how a client reaches every machine. It does not repeat the detailed
designs. It points to them instead.

## What BuildDog is meant to be

BuildDog is one app that runs across all of a person's machines. A window, a
browser tab or the phone connects to each machine's server and shows
everything as if it were one computer: every chat and every extension, from
every machine. Servers do not know about each other. The client does the
joining.

## The pieces

```mermaid
flowchart LR
  subgraph desk["A desktop (mac-mini)"]
    win["Desktop window<br/>(client)"]
    srv["Desktop server<br/>chats, agents, extensions"]
    wsl["WSL or SSH server<br/>chats, agents, extensions"]
    box["Chat container server<br/>copy of the desktop's extensions"]
  end
  subgraph air["Another desktop (dev-macbook-air)"]
    win2["Desktop window<br/>(client)"]
    srv2["Desktop server<br/>chats, agents, extensions"]
  end
  phone["Phone<br/>(client)"]
  tab["Browser tab<br/>(client)"]

  win -- "local" --> srv
  win -- "wsl: or ssh:" --> wsl
  win -- "tailnet:" --> srv2
  win2 -- "local" --> srv2
  win2 -- "tailnet:" --> srv
  win2 -. "relay: carried by the desktop" .-> box
  phone -- "tailnet" --> srv
  phone -- "tailnet" --> srv2
  tab -- "web listener" --> srv
  srv -. "starts and carries" .-> box
```

The solid arrows are connections that a client opens. The two dotted arrows
are the only places where one server touches another. A desktop starts its
own chat containers, and it carries a paired client's socket to one of them
(the `relay` route). The container's server then admits that client as the
desktop's device, with the grant that the client holds on the desktop.

**A server** runs on every machine that BuildDog works on:

- the desktop's own server, which runs inside the app;
- a server inside each WSL distribution, and on each SSH machine, when the
  desktop runs chats there;
- a server in each chat container;
- a standalone `studio-server serve`, which can also serve the web client.

A server owns the data and the agents of its machine: chats and their logs,
the agent CLIs, files and git, worktrees, pairing and permissions, and the
extensions that are installed there. It draws nothing. See
`docs/design/studio-server.md`, section 1.1, "The architecture principle: a
small server".

**A client** draws what servers send. There are three kinds:

- the desktop window;
- a browser tab on a server's web listener;
- the phone.

A client holds a connection to every server that it works with, and it builds
every view from what those servers send. A desktop window is a client of its
own server first, and of other servers as well.

## How a client reaches each machine

A client names each way to reach a server as a route
(`packages/studio-protocol/src/environment.ts`). The route kinds, best first:

| Route              | What it reaches                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `local`            | This machine's own server.                                                                         |
| `wsl:<distro>`     | The server inside a WSL distribution of this PC.                                                   |
| `tailnet:<pairing>` | A desktop that is paired over Tailscale, at `/tailnet/v1/studio`, with the pairing's token and scopes. |
| `ssh:<machine>`    | The server on an SSH machine that this client saved.                                               |
| `relay:<pairing>.<id>` | A container that a paired desktop made, through that desktop.                                  |

A paired device has no route yet to another desktop's WSL distribution or SSH
machine.

The pairing's grant decides what a client may do on a server, and the server
checks that grant on every call. See `docs/conversations.md`, "Remote connection over the tailnet"
and "Trust boundaries".

## Chats across machines

Each chat lives on the server that runs it. Another machine reads it from that
server while it shows it, and keeps no record of its own. That is the rule in
`AGENTS.md` that says "no chat record names another machine". A window keeps
only a small cache of each remote chat's last turns, so that it can draw them
while that machine is away.

This is why chats already work as one app: the window asks each server for its
chats and joins the lists itself.

## Extensions across machines

An extension is installed on a server, and it belongs to that server as a chat
does. Its worker, its storage and the tools that it gives agents all live on
that server, beside the agents that use them. One machine can have an
extension that another does not have.

An extension draws in one of two ways:

- **A surface.** The worker sends a layout and a block of data, and the client
  draws them with its own controls. No extension code runs in the client. Each
  viewer has its own state under `/view`, which the server keeps for that
  viewer. See `docs/design/extension-surfaces.md`.
- **A frame** (`"ui": "html"`). This is code that runs in a sandboxed frame in
  the client. It talks only to its own worker and has no network.

A worker never reaches another machine. To work with another machine, install
the extension on that machine's server. See
`packages/extension-sdk/guide/start.md`, "Where it runs, and who draws it".

### Which client draws which doors today

| Client             | Doors that it draws                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Desktop window     | Its own server's doors. It also draws its WSL and SSH servers' doors, as a separate icon for each machine ("Tasks on Ubuntu"), from `src/renderer/src/modules/machine-doors.tsx`. |
| Phone              | Each paired desktop's doors, listed one desktop after another (`mobile/src/features/doors/`).                       |
| Browser tab        | The doors of the server that serves it.                                                                              |

So a desktop window does not draw a paired desktop's doors at all. A desktop
paired over Tailscale is left out by `doorMachinesOf`, and an extension that
two machines both have shows as two separate doors wherever both are drawn.
That falls short of the intent above. The section below describes the change
that closes the gap.

## Planned: one door across every machine

Status: **proposed, waiting for the owner's approval.** Nothing in this section
is built yet.

**What it does.** A client shows one door for each extension. That door shows
the data from every server that the client reaches and that has the extension.
This includes desktops that are paired over Tailscale. The client does the
merging. The servers do not change how they serve a door, and they never learn
about each other.

**What stays as it is.** The client keeps one surface session for each
server, just as it does today. Each session has its own subscription, its own
reader, its own `/view`, and its own numbered edits
(`packages/surface-reader/src/session.ts` and `reader.ts`). A record stays on
the server where it was made, and every change to it goes back to that server.

**What the merge adds.** A layer over those sessions draws one tree from them:

1. **The layout** comes from the lead server. That is the client's own machine
   when it has the extension, and otherwise the first one that it reaches.
2. **The lists that the extension declares** are joined. The extension names
   them in its `extension.json`, on the door, for example
   `"merge": { "lists": ["/lanes/*", "/projects"], "sum": ["/view/counts/*"] }`.
   Every item of a joined list is drawn against its own server's data and its
   own `/view`. Its key is given the server's name in front, so that two
   servers' `t1` never meet.
3. **A press goes to the server that the item came from.** A card's move stays
   within its own server, since a task cannot change machines.
4. **The declared sums** are added up across servers, such as each lane's
   count.
5. **The door's sidebar list** is joined. Each machine's rows sit together
   under the machine's name. Choosing a row that every server has, such as
   "All projects", is sent to every server. Choosing a row that belongs to one
   server shows only that server's items.
6. **An overlay**, such as a task's drawer, is drawn from the server that the
   press that opened it went to.
7. **A server that is away** keeps its last items, drawn dimmed, until it comes
   back. A server whose extension sends a layout that does not match the lead's
   is left out, and the reason goes to the diagnostics log.

**What the board needs.** Sprint Engine, in the `builddog-extensions`
repository, declares its merge. Its "add a task" picker also has to send a new
task to the server that owns the project that was picked.

**Questions for the owner:**

- Should a door-wide setting, such as the board's "Agents pick up ready tasks"
  switch, be sent to every server, or shown once for each machine?
- Should the desktop window also merge its WSL and SSH doors into the one door,
  in place of today's separate icon for each machine? The design above assumes
  that it should.
