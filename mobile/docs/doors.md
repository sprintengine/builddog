# Phone doors

A door is a page that an extension adds to BuildDog, which fills the window
on the desktop, as Settings and the Extensions page do. The phone draws the
same doors as the desktop, from the same document, with the same host calls.
Canvas is one of them: it is an extension, and the phone has no Canvas of its
own.

## Where the doors are

Settings lists the doors of every paired desktop, and of its WSL
distributions and SSH machines, in its Desktops group, below Scheduled
agents, where Canvas used to be. Each row shows the door's title,
and the glyph that the door puts on the desktop's app rail when it has one.
With more than one paired desktop, a row also names its desktop. The doors are
read again each time Settings comes into view, in the order that the desktop's
rail puts them: by the extension's name, then by its install key, then by the
door's place in its extension.json.

A door's rail glyph is an SVG image that the extension ships. The desktop
serves it through `extension.content` (kind `railIcon`) as a data URL. The
phone reads the image out of the URL and rebuilds it from the drawing
allow-list in `src/components/document/rich/svgSanitizer.ts` before
react-native-svg draws it, so nothing in it links, loads or runs. Until it
arrives, or when there is none, a door glyph stands in.

## How a door is drawn

The phone is one more client of the desktop's extension frames, as a paired
desktop window is. The calls are in `src/api/extensionDoors.ts`:

- `extension.contributions` lists the doors. A desktop whose Studio does not
  offer `extension-frames`, or whose grant to this pairing does not reach
  `extension.contributions`, `extension.frame` and `extension.call`, lists
  none. A pairing that may read the chats holds what the doors need.
- `extension.frame` builds the door's document on the desktop, in the
  phone's theme (`builddog-dark` or `builddog-light`).
- Each host call that the door's frame makes goes to the desktop as
  `extension.call`, over the phone's one connection there. The desktop checks
  it as the extension, against its approval, and as this phone's pairing,
  against its grant, exactly as it checks a paired window's call.
- `extension.events`, `extension.studioEvents` and
  `extension.settingsChanged` carry the frame's pushes and the desktop's
  events, followed on the same connection.

The WebView loads a page of the phone's own around the door's document
(`doorPageHtml` in `src/features/doors/doorLogic.ts`), as a browser tab loads
the web listener's wrapper. The page holds the document as text, under the
frame's own policy, and runs no script of its own. The bridge that the WebView
injects (`DOOR_PAGE_BRIDGE`) puts the document in a frame that is sandboxed
with `allow-scripts` alone, so the extension's code runs in an opaque origin,
with no network and no reach into the page. It hands what the frame posts to
the app as JSON, and hands the frame what the app sends. The WebView keeps no
storage or cache, opens no windows, and refuses every load but the page itself
and the frame's own document.

The app's side of the bridge (`src/features/doors/doorHost.ts`) does what a
desktop window's bridge does. It holds each message to the frame's budget,
answers `ready` with `hello`, passes each host call to the desktop, and
carries out a client method only after the desktop admitted it. On the phone,
`toast` shows the phone's toast, `doors.open` opens another door of the same
extension, and `events.subscribe` follows the desktop's event. `tabs.focus`
answers that nothing was focused, since the phone has no tabs, `chat.quote`
answers that nothing was quoted, since the phone cannot see a press inside a
frame, and
`chat.draft` is refused, since the phone has no composer for it to fill. A
frame that leaves its document, or loads a second one, is closed. A call that
the desktop refuses as `frame_outdated` draws the door again.

## Doors of a desktop's WSL and SSH servers

Every BuildDog server hosts its own extensions. A desktop starts a server in
each WSL distribution that it runs chats in, and on each SSH machine, and an
extension installed there runs on that server, not on the desktop. The phone
shows one door for each extension, merged from every server that it reaches
and that has it (`docs/decisions/0002-one-door-for-each-extension.md` at the
root), as the desktop's window does. A frame door is the extension's own page,
which cannot be merged, so each machine's frame door is a door of its own,
named for its machine: "Canvas on Ubuntu". A frame door whose worker sets
its list (`sidebarFromWorker`) is the exception, which the section on a
frame door's joined list below describes.

The phone reaches only the desktop. It asks the desktop to carry its
connection to the server on the machine, exactly as it does for a chat
container: the ticket that it asks for names the server's environment id
(`ws-ticket { environmentId }`), and the socket opens on the path that the
answer gives. A target that names such a server says so in its `machine`
field (`src/api/desktopStudio.ts`). The desktop does not start a server that
is stopped.

A carried connection is open only while something holds it
(`holdCarriedStudio`), as a chat container's is. Each one takes one of the
pairing's sockets on the desktop, and keeps the desktop's own connection to
that server busy. Reading a machine's doors or a door's glyph holds the
connection for the read and for ten seconds after it, so that the glyphs
that follow a list share its connection, and then the connection closes. An
open door holds it while the door is on screen, and closing the door lets
it go.

The machines come from the shared list of places, which the phone reads only
through a pairing that is the owner's own (`machine:operate`). For each such
desktop, the phone takes each WSL distribution that the desktop runs (its
`via`) and each SSH machine that the desktop added (its `addedBy`), in
`src/features/doors/machineDoors.ts`. A pairing that is not the owner's
lists no machine doors, and the desktop refuses to carry a guest anyway. A
chat container is left out, as the desktop's window leaves it out, since it
carries a copy of the desktop's own extensions.

Settings lists each surface door once, with its own title, whichever of the
owner's desktops and their machines have it, in the order of the desktop's
rail (`doorEntriesOf` in `src/features/doors/machineDoors.ts`). A desktop that
is not the owner's own keeps its doors apart, opened on that desktop alone. A
machine whose server does not answer, because it is stopped or out of reach,
adds nothing and shows no error, and it joins the door the next time that it
answers.

A merged door holds one session for each server that has it, each over that
server's own connection (a machine's over the carried connection), and draws
them through the merge layer that every client shares
(`packages/surface-reader/src/merge.ts`, in `src/features/doors/useMergedDoorSession.ts`).
A press inside an item goes to that item's server, and a press on the rest
of the door goes to every server. The door's list joins every server's rows,
with each machine's rows under its name. An item of a server that is away is
drawn dimmed and takes no touch until the server is back. A chat that a press
names opens on the server that the press went to, a desktop's or one of its
machines' (`doorChatDeviceId`).

## A frame door's joined list

A frame door whose extension.json says `sidebarFromWorker: true` is one
door of the owner's own servers, as a surface door is. Its worker sets the
door's list with `studio.setDoorNav`, and the phone follows that list on
each server that has the door (`extension.doorNav`). The phone joins the
lists with the layer that the desktop's window uses
(`packages/surface-reader/src/frame-door.ts`, in
`src/features/doors/DoorScreen.tsx`): each machine's rows stand under its
name, and two servers that both have a row `b1` keep it as two rows.

The door's page is one server's frame at a time. It is the server of the row
that the person chose, or else the first server that set a list. A press on
a row of another server draws that server's frame, and the press is held
until the frame is ready. "New …" goes to the first server's frame. A row's
menu goes to the row's own server, whose frame is drawn and told the row
first. The frame's `studio.nav.set` does not change the list, which is the
workers', but the row that it selects is followed. A frame that is drawn
again is told the row that is chosen on its server first. A server that
stops answering keeps its last rows, dimmed and without presses, and one that
answers that it no longer has the door leaves with its rows. Such a door
of a desktop that is not the owner's own stays a door of that desktop alone,
and its list is that desktop's worker's.

## A door's navigation

A door whose extension.json says `sidebar: true` keeps its navigation in the
sidebar on the desktop. On the phone, that door opens on the same list, drawn
by the phone (`src/features/doors/DoorNavList.tsx`), while its frame loads
behind it. The list holds the rows that the frame set with `studio.nav.set`,
under their headings, with the row that makes a new one first, and marks the
row that the frame selected. The phone keeps the last list of each door while
the app runs, so the list shows at once when the door is opened again.

A press on a row shows the door, and sends the frame `nav.select` with the
row's id. A press on the row that makes a new one sends `nav.create`. A long
press opens the row's menu, and choosing an action sends `nav.menu` with the
row's id and the action's id. Back from the door, and the system's back and
the edge swipe, return to the list. Back from the list leaves the door.

On the bridge, the frame asks with the requests `nav.set` and `nav.select`,
and hears the events `nav.select`, `nav.create` and `nav.menu`, each in the
envelope's `evt`. Where the desktop's table of frame methods names the
navigation methods, the desktop admits them first, as it does every client
method. A desktop from before the door navigation contract does not name them,
and the phone draws the list without asking it.

## Verification

A harness build (`EXPO_PUBLIC_VERIFY_HARNESS=1`) answers with a fixture
(`src/__verify__/fakeDoors.ts`): the harness desktop has a Canvas door with a
rail glyph and a list of boards, and a door with neither. A door's document is
a small page that speaks the bridge's envelope. Reached by deep link:

- `builddog://verify/settings`
- `builddog://verify/door/dev_verify/sprintengine.canvas/boards`
- `builddog://verify/door/dev_verify/sprintengine.notes/notes`
