# 0001. One app across every machine, joined by the client

Date: 2026-12-18
Status: Accepted.

## Context

A person runs BuildDog on several machines: desktops paired over Tailscale,
WSL distributions, SSH machines, chat containers and a phone. They want to
control all of them as if they were one computer.

Chats already work that way, under two earlier rulings. A chat looks and
behaves the same on whichever machine it runs (owner ruling 2026-11-07), and
the server is small, while clients build every view (owner ruling 2026-10-02,
`docs/design/studio-server.md` section 1.1). Nothing stated the intent for the
whole product, so extensions were built to stop at the edge of each machine.

## Decision

- BuildDog is one app that runs across all of a person's machines.
- **Every machine that BuildDog works on runs a server.** That server owns its
  machine's data and agents: chats, agent CLIs, files and git, worktrees,
  pairing and permissions, and the extensions that are installed there.
- **A client draws, and it does the joining.** A desktop window, a browser tab
  and the phone each connect to every server that they can reach. They show
  everything from all of them as one app: every chat and every extension, from
  every machine. There is no separate icon, list or screen for each machine.
- **Servers do not know about each other.** A server never asks another server
  for data, and it keeps no record of another machine's chats or extension
  data. The one exception is transport. A desktop starts its own chat
  containers, and it carries a paired device's socket to its containers, WSL
  distributions and SSH machines (the `relay` route). It does not read what it
  carries.
- **Each record lives on one server, and a change goes back there.** A chat, a
  task or any other record stays on the server where it was made. A client
  sends every change to that server, and that server's agents do the work.
- **One machine may have what another does not.** A machine that lacks an
  extension simply adds nothing to it.
- **Client preferences stay in the client.** What a window shows, how it is
  filtered and what it remembers is kept by that client, not synced between
  servers.

## Consequences

- Every feature has to work from every client and for every machine that the
  client reaches. A feature that works only for the client's own machine is
  not finished.
- Merging happens in shared client code (`packages/client-runtime/` and
  `packages/surface-reader/`), so that the desktop, the browser tab and the
  phone merge the same way.
- An offline machine shows what the client last saw from it, dimmed, until it
  comes back.
- Nothing needs conflict resolution between servers, because no record exists
  on two servers.
