# 0002. One door for each extension, merged by the client

Date: 2026-12-18
Status: Accepted.

## Context

Record 0001 makes BuildDog one app across machines. An extension is installed
on a server, and its worker, its storage and its agent tools live there. Its
door is a surface: the worker sends a layout and a block of data, and every
client draws it with its own controls (`docs/design/extension-surfaces.md`).
Each viewer's state, under `/view`, is kept by the server for that viewer.

When the same extension is on several machines, a person wants one place to
see and work with all of it. For example, one Sprint Engine board should show
the tasks of every machine.

## Decision

- **A client shows one door for each extension**, whichever machines have it:
  the client's own, a paired desktop, a WSL distribution, an SSH machine, or a
  desktop's WSL or SSH machine that is reached through that desktop.
- **The client merges the door.** It keeps one surface session for each server
  that has the extension, each with its own subscription, `/view` and numbered
  edits. A layer over those sessions draws one tree:
  - The layout comes from the lead server. That is the client's own machine
    when it has the extension, and otherwise the first one that answers.
  - The extension declares in its `extension.json` which lists are joined and
    which values are added up, on the door, for example
    `"merge": { "lists": ["/lanes/*", "/projects"], "sum": ["/view/counts/*"], "rows": ["*"] }`.
    `rows` names the sidebar rows that belong to the whole door. Every other
    row belongs to the machine that lists it, even when another machine lists
    the same id, because two machines' records are different records.
  - Every item of a joined list is drawn against its own server's data and its
    own `/view`. Its key carries its server, so that two servers' `t1` never
    meet.
  - A press on an item goes to that item's server. A card cannot move to
    another machine.
  - The door's sidebar list is joined, with each machine's rows together under
    the machine's name.
  - The client owns the row that the person chose, as it owns every other
    preference of the person's (record 0001). It keeps every server on that
    row, and it never draws a door whose servers show different rows.
  - A row, an action or a setting that belongs to the whole door, such as "All
    projects" or the board's "Agents pick up ready tasks" switch, is sent to
    every server. Each server then acts on its own records only.
  - An overlay, such as a task's drawer, is drawn from the server that the
    press which opened it went to.
  - A server that is away keeps its last items, dimmed. A server whose layout
    does not match the lead's is left out, and the reason goes to the
    diagnostics log.
- **A frame door joins only its list.** A frame door (`"ui": "html"`) is the
  extension's own page, which cannot be merged. When its worker sets the
  door's sidebar list, and the door says so with `"sidebarFromWorker": true`,
  the client shows it as one door all the same:
  - Each server's worker sets its own list with `studio.setDoorNav`. The
    server keeps the last list for each door and sends it to the clients that
    follow it. The servers still know nothing of each other.
  - The client joins the lists with the same code that joins a surface door's
    list, so each machine's rows stand under the machine's name, and two
    machines' `b1` stay two rows.
  - The client owns the chosen row as a server and a row. Choosing a row
    draws that server's frame and sends it `nav.select`. The client follows
    the row that the frame then selects.
  - "New …" goes to the lead server, which is the client's own machine when
    it has the door, and otherwise the first one that answers. A row's menu
    goes to the row's own server, through its frame.
  - A server that is away keeps its last rows, dimmed. A server that answers
    that it no longer has the door is let go with its rows.
  - A client that cannot draw another server's frame lists only the rows of
    the servers whose frames it can draw.
- **The extension decides only what merges.** It never reaches another
  machine, and it does not need to know that it is merged.

## Consequences

- The `merge` field becomes part of the extension manifest and the SDK guide.
- The surface reader, which the desktop, the browser tab and the phone share,
  gains the merging layer. So every client merges the same way.
- A door that declares nothing still shows as one door. Its sidebar lists each
  machine's rows under the machine's name, and choosing a row draws that
  machine's surface.
- Sprint Engine declares its merge, and its "add a task" picker sends a new
  task to the server that owns the chosen project.
- A frame door that does not set `sidebarFromWorker` stays one door for each
  machine, named for its machine, because its list lives only in its page,
  and the client cannot read it without drawing every machine's page.
- `sidebarFromWorker` and the worker's `studio.setDoorNav` are part of the
  extension manifest and the SDK guide, from SDK 0.15.0. The Studio protocol
  gains the `extension.doorNav` subscription, which is additive.
- The server keeps a door's list in memory only. After the server restarts,
  the list is empty until the worker sets it again.
