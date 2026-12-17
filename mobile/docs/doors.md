# Phone doors

A door is a page that an extension adds to BuildDog, which fills the window
on the desktop, as Settings and the Extensions page do. The phone draws the
same doors as the desktop, from the same document, with the same host calls.
Canvas is one of them: it is an extension, and the phone has no Canvas of its
own.

## Where the doors are

Settings lists the doors of every paired desktop in its Desktops group, below
Scheduled agents, where Canvas used to be. Each row shows the door's title,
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
answers that nothing was focused, since the phone has no tabs, and
`chat.draft` is refused, since the phone has no composer for it to fill. A
frame that leaves its document, or loads a second one, is closed. A call that
the desktop refuses as `frame_outdated` draws the door again.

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
