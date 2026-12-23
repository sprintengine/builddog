# Extension surfaces: panels that a server owns and every client draws

Status: **being built**. Each section says what is built and what is not yet
built. The parts that are built are the catalogue's data form, the reader
that every client runs, its numbered edits, the local behaviour of the
interactive components, the worker's side: defining a panel, its models,
its actions and the seam that the host implements (section 13), with the
testing kit's headless viewer, and the wire from the worker on a server to
every client that reaches it, with the pane tab that draws a panel (section
9), the phone's own renderer (section 11) and the removal of the old panel
kind (section 12).

## 1. The rule

An extension belongs to a server, as a chat does. Any client that reaches that
server draws its panels.

- The extension is installed and approved on a machine's server. Its worker,
  its storage and its tools for agents live there, beside the agents that use
  them.
- A panel is a **surface**: a description in data, in A2UI 1.0, that the
  worker owns. The worker sends the layout once and the data as it changes. No
  extension code runs in any client.
- Every client draws a surface with its own controls from one catalogue: the
  desktop window, a paired desktop's window, the browser tab and the phone.
- An extension on one machine never serves a project on another machine. To
  have a board for a project on an SSH machine, install the extension on that
  machine's server.

What an extension supplies is logic, data and a layout of catalogue
components. When a feature has to own the pixels, the core ships that piece as
a catalogue component. The browser stays built in.

## 2. What A2UI 1.0 gives, and what we add

A2UI 1.0 gives:

- A flat list of components by id, with children by reference and one
  component whose id is `root`. A component is replaced on its own by sending
  it again.
- A data model with JSON Pointer bindings (`{"@path": "/x"}`), and lists drawn
  from an array through a template, with paths relative to the item.
- Partial data updates: a path and a value, where `null` removes a key.
- Two-way binding that writes locally at once and sends nothing. The worker
  sees the value with the next action.
- Catalogue functions that run in the client (`{"@call": ...}`), checks, and
  catalogues named by id.
- An action event with a name, the surface, the source component and a
  context of resolved values.

It does not give, and we add:

| Missing from A2UI 1.0                                                    | What we add                                                                                    | State                              |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------- |
| List items are keyed by position.                                        | A template names a `key`, and the reader keys items by it.                                     | Built                              |
| No function to set a path, and no conditional visibility.                | `set`, `toggle` and `clear`, and `visible` on every component.                                 | Built                              |
| No ordering or acknowledgement: a late update overwrites a local change. | Revisions and numbered edits (section 7).                                                      | Built in the reader and the worker |
| No array insert or move.                                                 | Lists change by replacing the array, so lists stay small and a board keeps one array per lane. | A rule for authors                 |
| Nothing about several clients viewing one surface.                       | The shared model and the view model (section 6).                                               | Built in the reader and the worker |
| No React Native renderer.                                                | The phone's renderer is ours (section 11).                                                     | Built                              |

## 3. The catalogue in its data form (built)

There is one catalogue, the components catalogue in
`packages/extension-sdk/src/components/catalog.ts`. Its data form is written
from the same table by `packages/extension-sdk/src/components/surface-catalog.ts`.

- **Its id is `builddog/catalog/10`** (`COMPONENT_CATALOG_ID`). A2UI matches a
  catalogue by its id alone, so the id carries the version
  (`COMPONENT_CATALOG_VERSION`). A new version of the catalogue is a new id.
  There is one id at any time and no negotiation: a client that is asked to
  draw a surface written for another id says so in one sentence and draws
  nothing.
- **The document** is `componentsCatalogDocument()`, an A2UI 1.0 catalogue
  document with `catalogId`, `protocolVersion` (`"1.0"`), `title`,
  `description`, `instructions`, `components`, `functions` and `$defs`. It is
  generated into `packages/extension-sdk/components.catalog.json` and shipped
  as `@builddog/extension-sdk/components.catalog.json`. The drift test in
  `packages/extension-sdk/test/generated-reference.test.ts` keeps the file
  equal to what the table produces; run it with
  `UPDATE_EXTENSION_REFERENCE=1` to rewrite the file. Never edit it by hand.
- **Each component** is defined as `allOf` the common
  `ComponentCommon`, the common `Checkable` where checks apply, and its own
  properties, with `unevaluatedProperties: false`. A slot's children and
  parents are `allowedChildren` and `allowedParents` (a Board holds Lanes, a
  Lane holds BoardCards and a LaneFoot, a Menu holds MenuItems and one Button
  or IconButton).
- **Props.** Every prop of the table appears with its own constraints. A data
  prop may be given as itself, bound, or computed: a plain string, number or
  boolean is `DynamicString`, `DynamicNumber` or `DynamicBoolean`, and a
  constrained one is `oneOf` its own schema, `DataBinding` and `FunctionCall`.
  A callback prop of the tree form (`onPress`, `onChange`, `onClose`, `onMove`)
  is an `Action`. The wire-only `$edit` of the tree form is not in the
  document. A null that a prop allows is written `{"const": null}`, not
  `{"type": "null"}`, because the A2UI package's schema loader reads a null
  type as any value, and a binding would then match two branches of `oneOf`.
- **Names that A2UI keeps.** No prop may be named `id`, `component`, `text`,
  `children`, or any of A2UI's `@` names. A Lane's and a BoardCard's `id`
  names the extension's lane or card, so in the data form they are `laneId`
  and `cardId`, which may be bound, and the reader maps them back to `id`. The
  document refuses to build if any other prop takes a kept name.
- **Patterns** in the document have no flags, since a JSON Schema pattern
  cannot carry one. The table's patterns may have only `u`, so the document
  and the checker accept the same values. A Link's `href` spells out either
  case.
- **Text and children.** A component that holds text (Button, Badge, Link,
  Code, and Text, Heading and BoardCard) takes it as `text`, a
  `DynamicString`. A component that holds components takes `children`, which
  references `#/$defs/ChildList`: the ids of other components in order, or one
  template. Text, Heading and BoardCard take both, and the text comes first.
- **Templates.** A template is `{"componentId": "row", "path": "/tasks",
"key": "id"}`. All three fields are required and there are no others. `key`
  is a path, relative to the item, whose value (a string or a number)
  identifies the item. Two items with the same key, or an item with no key,
  are left out with a warning.
- **`visible`** is accepted on every component as a `DynamicBoolean`. A
  component that is not visible is not drawn, and neither is anything it
  holds. A check's result counts as its `valid`. In the tree form, `visible`
  is a common prop (`COMPONENT_COMMON_PROPS`) that the checker checks and then
  leaves out of what is drawn.
- **Checks.** `@checks` is accepted on Button, IconButton and MenuItem, which
  a failing check disables, and on Input, Textarea and DateTimeInput, which a
  failing check marks as invalid (`SURFACE_CHECK_EFFECTS`). The first failing
  check's message becomes a Button's or an IconButton's tooltip when it has
  none of its own.
- **Functions** (`SURFACE_FUNCTIONS`). Every one runs in the client
  (`allowedCallers: "rendererOnly"`). They keep the argument names of the A2UI
  basic catalogue.

| Function         | Arguments                                                 | Returns                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set`            | `path`, `value`                                           | nothing; writes the viewer's own copy of the data                                                                                                                                                    |
| `toggle`         | `path`                                                    | nothing; flips a boolean, and a missing value becomes true                                                                                                                                           |
| `clear`          | `path`                                                    | nothing; removes the value                                                                                                                                                                           |
| `required`       | `value`                                                   | a check: not null, not empty text, not an empty list                                                                                                                                                 |
| `regex`          | `value`, `pattern`                                        | a check: the whole value matches a pattern of the safe subset (section 10)                                                                                                                           |
| `length`         | `value`, `min?`, `max?`                                   | a check                                                                                                                                                                                              |
| `numeric`        | `value`, `min?`, `max?`                                   | a check                                                                                                                                                                                              |
| `email`          | `value`                                                   | a check                                                                                                                                                                                              |
| `and`, `or`      | `values`, at most 64                                      | a boolean                                                                                                                                                                                            |
| `not`            | `value`                                                   | a boolean                                                                                                                                                                                            |
| `formatString`   | `value`                                                   | text with each `${path}` replaced by a text, a number or a boolean; a call, an object or a list is left empty                                                                                        |
| `formatNumber`   | `value`, `decimals?`, `grouping?`                         | text in the viewer's language                                                                                                                                                                        |
| `formatCurrency` | `value`, `currency`, `decimals?`, `grouping?`             | text in the viewer's language                                                                                                                                                                        |
| `formatDate`     | `value`, `format`                                         | text, by a pattern of y, M, d, E, H, h, m, s and a, at most 64 characters and 32 parts                                                                                                               |
| `pluralize`      | `value`, `other`, and `zero`, `one`, `two`, `few`, `many` | text                                                                                                                                                                                                 |
| `openUrl`        | `url`                                                     | nothing; opens an https, http or mailto address, and only from a press                                                                                                                               |
| `openChat`       | `id`, `workspaceId?`, `item?`                             | nothing; brings a chat to the front, by its agent id, at the step, message, turn or lane that `item` names, and only from a press                                                                    |
| `quoteInChat`    | `id`, `workspaceId?`, `text`                              | nothing; puts a text in a chat's message box as a quote, and only from a press                                                                                                                       |
| `openFile`       | `path`, `line?`, `column?`                                | nothing; brings a file of the surface's workspace to the front, by its path there, with its editor at a line and a column (whole numbers from 1; a column only beside a line), and only from a press |

`openChat` and `openFile` take what the window's `tabs.focus` takes, so a
client brings a chat or a file forward as a frame's `tabs.focus` does. The reader
checks their arguments and hands them to its host (`openChat`, `openFile`),
which knows the surface's workspace and refuses a path outside it. The host
answers whether it could, and the session says a sentence when it could not:
that the chat is not here, that the chat no longer holds the `item`, or that
the quoted text is too long.

The paths that `set`, `toggle` and `clear` take are relative to a template's
item when they have no leading `/`, as a binding's are. A function that
returns nothing (`set`, `toggle`, `clear` and `openUrl`, and any opening
function that is added later) changes something, so it may be called only
inside an action. A message that calls one anywhere else is refused when it
is applied.

The types of the data form are in `packages/extension-sdk/src/components/types.ts`:
`SurfaceDataBinding`, `SurfaceFunctionCall`, `SurfaceDynamic`,
`SurfaceTemplate`, `SurfaceChildList`, `SurfaceAction`, `SurfaceCheck`,
`SurfaceComponent` and `SurfaceClientCall`.

## 4. The reader (built)

`packages/surface-reader/` is what every client runs to hold a surface. It is
in its own package, imported from source by path as the other packages are, so
that the desktop window, the web client (the same renderer, built for a
browser) and the phone (whose bundler reads `packages/` as source) all import
it. It is held to what the phone provides: `tsconfig.portable.json` type
checks it with no DOM and no Node types. It is not published.

`packages/surface-reader/src/reader.ts` is the only module that imports
`@a2ui/web_core`, pinned at exactly 0.17.0, and only its root entry. The
package's zod 3 stays behind it, and its `/v1_0` entry, its renderers, web
components and styles are never imported. Everything else in the package is
plain TypeScript.

```ts
const reader = createSurfaceReader({
  send(up) {}, // a SurfaceUp for the worker: an action, with its number
  openUrl(url) {}, // after a press only
  openChat({ id, workspaceId, item }) {}, // after a press only
  quoteInChat({ id, workspaceId, text }) {}, // after a press only
  openFile({ path, line, column }) {}, // after a press only
  locale: 'en', // for the format functions
  timeZone: undefined, // the machine's own
  now: Date.now, // stamps each action
})
reader.receive(down) // a SurfaceDown: { ok: true, refused? } or { ok: false, error: sentence, refused? }
reader.apply(messages) // A2UI messages with no envelope, one or a list: { ok: true } or { ok: false, error }
reader.view() // the tree for ComponentsView, already checked by parseComponentTree
reader.dispatch(callback, args, { edit, gesture }) // ComponentsView's dispatch, and the window's grant
reader.read('/path') // the data as it is drawn
reader.revision // the revision that the last envelope carried
reader.pendingEdits // the numbers of the edits that wait for the worker
reader.subscribe(listener) // called after anything that changes the view
reader.surfaceId
reader.dispose()
```

The envelopes are `SurfaceDown` and `SurfaceUp`, in
`packages/extension-sdk/src/surfaces/envelope.ts`, which the SDK exports.
`apply` takes A2UI that has no envelope, such as a surface translated from
the basic catalogue; it changes no revision and answers no edit.

**Every message is hostile input to the window.** A surface comes from a
worker, which is third-party code, so the reader never throws into the
window, never runs a side effect while it draws, and never does unbounded
work. Each of these is a rule below, with the limit that holds it.

What it does:

- **It never throws.** A message that cannot be read is refused with a
  sentence, whatever its shape: a component that is not an object with a text
  id and a text type is refused before anything else reads it. A fault while
  the tree is built refuses the view with a sentence. A press or an edit that
  fails (a binding that cannot take the write, an event that resolves to
  nothing) becomes a warning shown with the view until the next message, and
  the edit is still answered.
- **It reads A2UI 1.0 only.** A message whose `version` is not `"1.0"` is
  refused with a sentence. The A2UI package itself would accept 0.8 and 0.9,
  so the reader checks first.
- **It draws its catalogue and the older ones.** Each catalogue only adds
  to the one before it, so a `createSurface` written for an older
  `builddog/catalog/N` is drawn as `builddog/catalog/10`. One that names a
  newer catalogue, or one that is not BuildDog's, is refused with a
  sentence.
- **One reader holds one surface.** A message for another surface is refused.
  A `createSurface` for the surface it holds starts it over, which is what a
  viewer that subscribes again receives. The replacement is built apart and
  swapped in only when it is accepted, so a refused one leaves the surface on
  screen and its local writes as they were.
- **A refused message leaves the surface as it was.** The A2UI package
  validates each component against the catalogue's document; an unknown prop,
  a value of the wrong kind or a component that the catalogue lacks refuses
  the whole message. A reference to a component that has not arrived yet is
  allowed, since a surface may be built in several messages, and the
  component is left out with a warning until it arrives.
- **Templates are checked by the reader**, because the A2UI package checks a
  child list by its own rules, which know no key. A template has exactly
  `componentId`, `path` and `key`. Only the basic catalogue's translator may
  key one by position (section 5).
- **No path passes through `__proto__`, `constructor` or `prototype`.** A
  message that names one in a template, a binding or a call's path is refused
  when it is applied.
- **The tree** is the one that the tree form's checker and `ComponentsView`
  already draw. A static child's key is its component id; a template item's key
  is the value at its `key`. Text is the node's first child.
- **Callbacks are stable by instance.** Each action prop and each edit becomes
  a `{"$callback": "s12"}` whose id is kept for that component instance. An
  instance is named by the whole path of quoted component ids and item keys
  from the root, and not by position, so the Button in each item of a list is
  its own. When a message has arrived since the last view, `dispatch` builds
  the view again first, so a press or a keystroke on an item that has moved
  reaches that item. A callback that is no longer drawn does nothing.
- **A two-way write is local and immediate.** When a value control's value prop
  is bound (an Input's or a Select's `value`, a Switch's or a Checkbox's
  `checked`, a Collapsible's `open`, a Table's, a Tree's or a Timeline's
  `selected`, an AgentPicker's `cli`, `model` and `effort`, and no other prop of it, and an
  overlay's `open`), the reader gives the control a change callback that
  writes the new value into its data model at once and sends nothing. If the
  author also gave the change prop an action, it runs after the write, so its
  context sees the new value. Such a write, and one by `set`, `toggle` or
  `clear`, is the viewer's own: it is never an edit, and it stays until the
  worker writes the same path.
- **Edits are acknowledged at once.** The window's edit protocol
  (`componentValue.ts`) holds what the person typed until a render says that the
  edit was handled. The reader applies an edit when it receives it, so every
  render tags the control's `$edit` with the newest edit it has applied.
- **An event becomes one action message** for the worker:
  `{"version": "1.0", "action": {"name", "surfaceId", "sourceComponentId",
"timestamp", "context", "userMessage"?}}`, with the context resolved against
  the data at the item where it was pressed, sent as a `SurfaceUp` with the
  revision that the viewer had and the action's number.
  What a control itself reports (a Board's move, a Table's sort, a Tree's
  or a Timeline's item) is put in the context as `$event`.
- **Drawing only reads.** Building the tree evaluates bindings, checks and
  formats, and never calls the host or writes the data model. A function that
  changes something runs only while an action runs, and a message that calls
  one outside an action is refused when it is applied.
- **A function call in an action runs in the reader.** `set`, `toggle` and
  `clear` write its data model, and `openUrl`, `openChat` and `openFile` call
  the host's.
- **Activation is the window's.** `dispatch` takes the window's gesture grant,
  the one that its stationary rule gives a press on a control that stood
  still. Only a press on a Button, IconButton, ListItem, Link or MenuItem with
  that grant may run a function that needs a press. An edit, a close, a move,
  a selection or a table's load-more never may, whatever it claims. The reader
  tells the A2UI package whether the action was activated, so the package
  never falls back to `navigator.userActivation`.
- **Work is budgeted.** Each view and each action runs within
  `SURFACE_DRAW_BUDGET`, 500,000 steps. A component, an item of a template (a
  skipped one too), each value of an expression before it runs, each segment
  of a binding's path and of a template's key path, each function call and
  each item of its arguments costs a step. A template reads its key path once
  for the list, not once for each item. Text is charged by its
  length, a date pattern by its parts, and a pattern test by the ways that its
  quantifiers can divide the text. A view that runs out is refused with a
  sentence.
- **`sendDataModel` is not honoured.** The worker reads what it needs from
  each action's context; the viewer's own data stays with the viewer.

Tests: `packages/surface-reader/test/reader.test.ts`,
`packages/surface-reader/test/edits.test.ts` (section 7),
`packages/surface-reader/test/local-behaviour.test.ts` (section 8), and
`src/renderer/src/components/extensions/components/surfaceReaderView.test.tsx`,
which draws a surface with the window's own `ComponentsView`, types into it,
presses it, and moves a card on a board drawn from data.

**The fake worker** in `packages/surface-reader/test/fakeWorker.ts` drives a
reader with no server: `createFakeWorker({ surface, components, data,
onAction, latency })` holds a shared model, answers each action by changing
the model or refusing it with a sentence, and sends `SurfaceDown` envelopes.
Each viewer from `connect()` has its own reader and two queues, which a test
delivers by hand (`deliverDown`, `deliverDownAt` for one out of its order,
`deliverUp`, `settle`) or which deliver themselves after a set latency, and
`reconnect()` subscribes again from a fresh snapshot. Later tests (the worker
API, the pane tab, the phone's renderer) use it too.

## 5. The basic catalogue mapped onto ours (built)

A2UI that an agent or another server writes is written for the A2UI basic
catalogue (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`).
`createBasicCatalogTranslator()` in `packages/surface-reader/src/basic-catalog.ts`
translates such messages, one at a time, into messages for our catalogue. The
reader itself reads only ours. The table is `BASIC_COMPONENT_RULES`, with the
few cases that need more in `translateBasicComponent`. Data and functions pass
through unchanged. The host passes the translator the sentences that are drawn
in place of what cannot be mapped (`BasicCatalogCopy`), from
`copy.extensions.basicCatalog` in `src/shared/copy/en.ts`.

| Basic                          | Ours                                                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `Text`                         | `Text`; `caption` is muted small text; a literal text that starts with `#`, `##` or `###` is a `Heading`                          |
| `Row`                          | `Row`; `spaceBetween` is `between`                                                                                                |
| `Column`                       | `Stack`                                                                                                                           |
| `List`                         | `Stack`, or `Row` when it is horizontal                                                                                           |
| `Card`                         | `Card`, its `child` as its children                                                                                               |
| `Tabs`                         | `Tabs`, with a `Tab` for each tab                                                                                                 |
| `Divider`                      | `Separator`                                                                                                                       |
| `Button`                       | `Button` with its child Text's text; `IconButton` when its child is an Icon; `primary` is solid and accent, `borderless` is ghost |
| `TextField`                    | `Input`, or `Textarea` for `longText`; `obscured` is a password                                                                   |
| `CheckBox`                     | `Checkbox`                                                                                                                        |
| `ChoicePicker` with one choice | `RadioGroup`                                                                                                                      |
| `Slider`                       | `Slider`, its `steps` as a `step`                                                                                                 |
| `Icon`                         | `Icon`, by `BASIC_ICONS`; any other name in our spelling, which draws the neutral mark                                            |

What cannot be mapped is drawn as a muted line of text that says so:

- `Image`, `Video` and `AudioPlayer`: our catalogue draws only an
  extension's own image files, and no media from an address.
- `Modal`: a basic Modal opens from its trigger by itself. Ours opens from the
  viewer's own data (section 8), so a Modal would be a Dialog with a path
  under `/view` made up for it and a `set` on its trigger. That mapping is not
  written yet.
- `DateTimeInput`: the basic one is ISO 8601 text with date and time each
  optional; ours is an instant in milliseconds.
- `ChoicePicker` with several choices: our catalogue has no control for several
  choices at once.

Other gaps:

- A basic template names no key. The translator gives it the reserved key
  `@index`, which keys items by position, as the basic catalogue does, and
  marks the template with a symbol that JSON cannot carry. The reader refuses
  `@index` on a template without that mark, so no surface of our own can use
  it. An item keyed by position loses its state when the list is reordered.
- One basic choice is a list of one value, and ours is a string, so a
  `RadioGroup` drawn from a basic `ChoicePicker` drops a list value with a
  warning, and writes a string.
- A Button's label is taken from its child Text when the Text arrives in the
  same message or earlier. A Text that arrives later is not picked up.
- `weight` is dropped, and `justify` other than start, center, end and
  `spaceBetween` is dropped.
- An option's label that is bound, a Tab's title that is bound, and an icon
  given as an SVG path are not carried.
- `formatString` replaces paths only. An expression that calls a function
  inside `${}` is left empty, and so is a path to an object or a list.

Tests: `packages/surface-reader/test/basic-catalog.test.ts` reads every one of
the specification's 1.0 examples, copied into
`packages/surface-reader/test/fixtures/basic-1.0/` with their licence, through
the translator and the reader, and checks that each draws.

## 6. The shared model and the view model (built)

- The worker holds one **shared model** for each panel and workspace: the
  tasks, the reviews, the counts.
- Each viewer has its own **view model** under `/view` in the surface's data:
  which drawer is open, drafts in a form, the selection. The server sets it when
  the surface is created (this is where the argument of `openPanel` arrives).
- The worker may write a viewer's `/view` at any time, not only in answer to
  that viewer's action. A drawer that shows one task's detail needs this: an
  A2UI binding cannot look a path up through another value, so the worker
  copies the task into the viewer's `/view` and writes it again when another
  viewer changes the task.
- A viewer subscribes and receives `createSurface` with the layout and a
  snapshot at a revision, then `updateDataModel` messages. Two windows on one
  board see each other's changes and keep their own drawers.

What is built, in the reader:

- `set`, `toggle`, `clear` and the two-way bindings write only the viewer's
  own copy, and nothing that the worker sends later undoes them, unless the
  worker writes the same path.
- A message from the worker that writes a path under `/view` is applied, and
  it wins over the viewer's own value at that path only. A write of `/view`
  as a whole, or of the whole model, is taken key by key: each key of `/view`
  that it carries wins, and the viewer keeps its own value under every other
  key.
- An overlay's `open` must be bound to a path under `/view`
  (`SURFACE_VIEW_STATE`), and a message that binds it elsewhere is refused.
- When the worker replaces its whole model with one that has no `view`, the
  viewer keeps its own `/view`. A viewer that subscribes again keeps its own
  keys too, and takes the keys that the worker holds for it from the
  snapshot. So its open drawer and its half-typed draft survive a dropped
  connection, and a detail that changed meanwhile is fresh.
- The window can always close a Dialog or a Drawer, whatever the worker last
  wrote to its `open`.

**An author keeps drafts and open state in paths that the worker does not
write**, at creation or later. A key that the worker writes is the worker's:
its next write replaces what the person typed there.

What is built in the worker (`packages/extension-sdk/src/surfaces/panel.ts`):
a panel keeps one shared model for each workspace and a view for each viewer.
A change to the shared model goes to every viewer of the workspace as the
smallest `updateDataModel` messages (`model.ts`: an object changes key by key,
a list of the same length item by item, and a list whose length changed is
sent whole). The shared model may not hold the key `view`. The worker writes
a viewer's `/view` whenever it likes, and the write goes to that viewer alone:
with the `view` that an action's handler is handed, which keeps working after
the handler, with `panel.view(viewerId)`, or with `panel.views(workspaceId)`
for every viewer of a workspace. A view is at most 32 KiB, and a write that
would take any viewer past it writes none. `openPanel` with new `args` for a
viewer that already shows the panel sends its whole `/view` again (`reopen`).
Since the reader takes a whole `/view` key by key, a whole write (a reopen,
`write('/view', value)`, or the fallback past 256 messages) first removes, one
message each, the keys that the worker held for that viewer and that the new
view lacks. So the viewer and the worker agree on the worker's keys, and the
viewer's own keys, which the worker never held, stay.

Since a write wins at its path, and a viewer that subscribes again takes the
keys that the worker holds for it, the template and the proof keep the draft
out of the view that the panel makes. A value control whose bound path holds
nothing shows the default that it gives (`defaultValue`, `defaultChecked`,
`defaultOpen` or `defaultSelected`), and without one it shows empty in the
reader's view (an Input or a Textarea empty, a
Checkbox, a Switch or a Collapsible off, a DateTimeInput with no moment; a
Slider and Tabs have no empty value and keep what they show). So the worker
empties the box after an add with `view.remove('/view/draft')`, and holds
nothing of the draft, so that a reconnect cannot wipe what a person is
typing.

## 7. Revisions and numbered edits (built)

- Every message from the server carries the shared model's revision, and
  the number of the last action that it has answered from that viewer.
- A viewer numbers every action that it sends, from one, one more each time.
  The worker answers every one, applied or refused with a sentence. So a press
  from a device that may only look, an action that the worker does not know,
  or a handler that throws is refused in words, and not dropped silently.
- A component that changes shared data locally (a board move) also records a
  pending edit under its action's number, and applies it to its copy at once.
- When an update arrives, the client applies it to the server's copy and then
  replays its pending edits that the server has not answered yet. So a late
  update cannot undo a move.
- One envelope from the server is one transaction. It carries a list of A2UI
  messages, and the client applies all of them or none of them, and draws
  once. A move changes two lanes' lists, and with one message at a time
  another viewer would see the card vanish after the first, or doubled the
  other way round.
- A refused action's sentence is shown. When it had a pending edit, the edit
  is dropped and the card goes back.

**The revision and the action's number travel beside the A2UI messages, not
inside them.** The A2UI package validates each message strictly: an `updateDataModel`
or an `action` with a field that the protocol does not define is refused. So
the envelope (`packages/extension-sdk/src/surfaces/envelope.ts`) carries
`SurfaceDown { surface, revision, appliedEdit, messages?, refused? }` from the
worker, with at most 256 messages, and `SurfaceUp { surface, edit, revision,
message }` from a viewer.

How the reader keeps it (`reader.ts`):

- It keeps two layers. The first is the data as the worker last sent it, with
  the viewer's own writes on it (section 6). The second is the list of pending
  edits, each a number and a function that makes the change in what is drawn.
  What is drawn is the first layer with the pending edits replayed over it, in
  order.
- **The work is bounded.** What is drawn differs from the first layer only at
  the paths that the pending edits changed: the lists of the lanes and their
  counts. So after an envelope, only those paths and the paths that the
  envelope wrote are copied across, and the edits are made again over them;
  the whole model is never copied for a small update. The first layer itself
  is held to the limits of one message: 512 KiB measured, 50,000 objects and
  lists, and 128 deep. An envelope that would pass them is refused, and its
  writes are taken back. So an envelope costs at most one walk of the model to
  measure it, and copies of what it wrote and of the lists that the moves
  change.
- A pending edit names what it changes by keys, not by positions: a board's
  move finds its card by the template's key in whichever lane of the board
  holds it, and each lane's list is found by the lane's key. So it replays
  correctly over an update that reordered the lists, over an earlier move of
  the same card that the worker refused, and over the worker moving the card
  elsewhere before it saw this move.
- The worker's updates are written to the first layer, never to what is
  drawn, and what is drawn is made again from it. Where a move waits, a path
  of the worker's can hold another item in what is drawn, so an update written
  there would land on the wrong card, or be refused.
- `receive` applies the envelope's messages to the first layer as one
  transaction, then drops every edit up to `appliedEdit`, and gives back
  `refused` for any refused action, with or without a pending edit. A dropped
  edit that the worker applied is in the worker's data by then; one that it
  refused is gone, so the card goes back.
- `appliedEdit` is a whole number that is not negative, not lower than the
  last one, and not higher than the highest number that the viewer has sent.
  An envelope that breaks this is refused with a sentence and changes
  nothing. A snapshot starts the tracking again. `refused` is given back only
  by the envelope that answers its action for the first time, so a sentence is
  shown once.
- An envelope whose messages are refused still answers the viewer's actions,
  when its revision is not older: its edits up to `appliedEdit` are dropped,
  and its `refused` is given back beside the error. Otherwise a refused move
  would stay drawn and its sentence would be lost. Its revision is not taken,
  since its messages were not.
- In one envelope, a `createSurface` comes first and a `deleteSurface` last,
  there is at most one `createSurface` or `updateComponents`, and an update of
  the whole model gives it as an object. An envelope that breaks one of these
  is refused with a sentence.
- A write of the viewer's own inside a moved card (a `set` from its menu)
  goes to the first layer too, where the card is found by its key in
  whichever lane holds it there. So the next replay keeps it.
- An edit whose target has gone (the card is in no lane, or the lane that it
  entered was removed) is dropped while it is replayed, without an error. One that throws is
  dropped too.
- There is no timer. An edit lives until the worker answers it, the surface is
  deleted, or a fresh snapshot arrives.
- The reader calls `send` once the action is over, with its own state for the
  action reset, so a host that answers at once from inside `send` (a worker in
  the same process) finds the reader between actions. When `send` throws, the
  change drawn ahead is let go, so that it does not wait for an answer that
  will not come, and the warning is shown. Its number is used up, since the
  worker may have seen it, so the worker may see a gap in the numbers.
- A message whose revision is older than the surface's is refused with a
  sentence, and the surface stays as it was. Over one ordered connection that
  cannot happen; a client that sees it should subscribe again.
- A fresh snapshot (`createSurface`, which a viewer that subscribes again
  receives) drops every pending edit, since the edits sent on the old
  connection will not be answered on the new one, and the action numbers start
  again from one.
- At most 64 edits wait at once. A move past that is drawn where the data
  says, as a move that the reader cannot draw ahead is. It is numbered like
  any other action.

**Two rules for the worker API.** First, it answers every action, with an
envelope that carries no message when the action changed nothing. Second, an
action that changes several paths reaches each viewer as one envelope that
holds all of its updates, and the acting viewer's envelope also carries the
answer (`appliedEdit`). The fake worker keeps both rules.

How the worker answers it (`panel.ts`): every `SurfaceUp` reaches the handler
with `event.edit`. The handler applies it by returning (or with
`edit.apply()`), or refuses it with `edit.refuse(sentence)`. The worker
refuses for the author a press from a device that may only look ("<device>
may look at this panel but not change it."), an action that the panel has no
handler for ("This panel cannot do that."), a handler that throws ("The
extension could not do this."), a handler that takes longer than 30 seconds
("The extension took too long to do this.", after which the viewer's next
action is handled and a late answer does nothing) and a message that it
cannot read ("BuildDog could not read this change."). An action whose number is not above the newest
from that viewer is a replay, and is ignored; a gap in the numbers is fine.
A viewer's actions are handled one after another, so its `appliedEdit` only
grows. Each subscription is a viewer of its own, so the count starts again
from zero with it, as the reader's does with a snapshot.

How the worker sends it: the changes of one flush (at most one every 50 ms
for each panel and workspace) reach each viewer as one envelope. It holds the
shared model's updates, then that viewer's view writes, and carries the
highest action of that viewer that the flush answered as `appliedEdit`. A
refusal ends the envelope before it, and goes as an envelope of its own with
`refused` and no messages, so that the answers stay in order and the data of
an action that was applied always arrives with its answer or before it. An
envelope holds at most 256 messages. When a flush has 256 updates of the
shared model or more, the shared model goes as one update of the whole model,
which the reader takes key by key and which leaves each viewer's `/view`
alone. When a viewer's view writes would take its envelope past 256, they go
as one write of the `/view` that the worker holds for it. If the removals
before that write still pass 256, the messages go in several envelopes, and
only the last carries the answer. A snapshot is two envelopes, since
an envelope holds at most one `createSurface` or `updateComponents`: the
`createSurface` with the data, and then the layout.

**The revision counts the shared model's changes.** It grows by one with each
flush that changes the shared model, whatever the number of messages, and
every viewer of the workspace sees the same revision for the same model. An
envelope that carries only view writes or answers carries the revision as it
was. So `event.revision` and `model.revision` name a state of the model that
every viewer can be compared against.

## 8. Local behaviour belongs to the component (built in the reader and the window)

A panel is data, so it cannot script a gesture. Each interactive component has
its behaviour defined once in the catalogue and built once in each renderer,
and it works on the reader's data with no round trip.

| Component                                                                   | What the person does                                                                         | What changes at once                                                                     | What is sent, and when                                                                                                    |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Board                                                                       | drags a card and drops it; Alt and an arrow key; "Move to" a lane in the card's context menu | the card in the reader's copy, as a pending edit, with the bound counts of the two lanes | one action on the drop, the key or the menu item, with the move as `$event` and the edit's number; nothing while dragging |
| Drawer, Dialog                                                              | closes it: Escape, the scrim, its close or cancel button                                     | its `open` path under `/view`                                                            | nothing                                                                                                                   |
| Dialog                                                                      | confirms                                                                                     | its `open` path, closed                                                                  | the confirm's action                                                                                                      |
| Menu with a button                                                          | opens it, chooses an item, presses outside                                                   | its `open` path under `/view`, when it has one                                           | the item's action, if it has one                                                                                          |
| Input, Textarea, Select, RadioGroup, Checkbox, DateTimeInput, AgentPicker   | types, picks, ticks                                                                          | the bound path                                                                           | nothing; the values go with the next action that names them in its context                                                |
| Button, IconButton, MenuItem, Link with `openUrl`, `openChat` or `openFile` | presses                                                                                      | nothing                                                                                  | nothing; the host opens the link, the chat or the file                                                                    |

- **Board.** Its lanes and cards come from data through keyed templates. While
  a card is dragged, only the window's drawing changes (the card in flight,
  the drop line). On release, the window sends one `onMove` with the card,
  the lane it left, the lane it entered and its new index, which is its place
  among the cards drawn there. The reader adds `beforeCardId`, the card drawn
  at that place, or null for the end of the lane, makes the move in its copy
  as a pending edit, and sends one `SurfaceUp` with the edit's number. The
  move records where it goes by that neighbour and not by an index in the
  data, since the drawn list leaves out items that are hidden, unkeyed or
  doubled: on replay the card goes before its neighbour, or at the end of the
  lane when the neighbour has gone. A keyboard move and a "Move to" do the same, one move each.
  A lane whose list is capped states its real count by binding `count`, and
  the move adds to and takes from the two lanes' counts. A board whose cards
  are not drawn from data (static cards) sends the move numbered as any action
  is, and the card is drawn where the data says.
- **Overlays.** A Dialog's and a Drawer's `open` is required, and bound to a
  path under `/view`; a Menu's may be. `set`, `toggle` and `clear` open them,
  and the component writes the path as the person closes them, so opening and
  closing send nothing. The window keeps today's rules: an overlay is modal
  for its panel only, the window can always close a dialog, and an overlay
  takes focus only when the person was working in the panel. A context menu
  opens at the pointer on one card, so it keeps its open state in the window.
  Closing is the viewer's own act, and the layout cannot undo it: an
  overlay's `onClose`, and a bound Menu's `onOpenChange`, is an event for the
  worker or absent, and never a call of a function that runs in the client.
  A message that gives one a function call is refused when it is applied,
  since a close that sets its own `open` again would reopen the overlay at
  once.
- **One overlay, outside the list.** An overlay's `open` is one absolute path
  under `/view`, so a Dialog, a Drawer or a Menu with a bound `open` in an
  item of a template would open on every item at once. A message that puts
  one there, by itself or with the components already held, is refused when
  it is applied, with a sentence that says to keep one overlay outside the
  list and the chosen item under `/view`.
- **Inputs and pickers.** As section 4 says. The AgentPicker's list of
  runtimes is drawn by the window, as now, and the panel's data holds only the
  choice. The picker lists the runtimes of the surface's server: not yet
  built, since the window lists its own today.
- **Opening things.** `openUrl`, `openChat`, `quoteInChat` and `openFile` need a press
  (`requiresUserActivation`). The reader runs them only from a press that
  `dispatch` was given the window's gesture grant for, so only a press that
  the window's stationary rule accepts opens anything.

The window's board (`componentsBoard.tsx`) keeps no moves of its own. It
sends each move numbered, and the reader's tree already shows the move as a
pending edit, so the board draws the tree that it is given.

## 9. The wire and the clients (built)

A surface panel belongs to the server whose worker owns it, as a chat does.
Every client that reaches that server draws it with its own controls, and no
code of the extension runs in any client.

**The protocol** (`packages/studio-protocol/src/surfaces.ts`) is behind the
capability `surface-panels`, which a server advertises when it hosts
extensions:

- The push topic `surfaces.panel`, with the params
  `{ extensionId, panelId, workspaceId: string | null, agentId?, args? }`, is
  the subscription. `agentId` is the agent whose chat was in front when the
  person opened the panel: the window and the browser tab read it from the
  chat's layout, and the phone from the chat's page that opened the panel. It
  only tells the panel what the person was looking at, and grants nothing.
  Each payload is either
  `{ type: 'down', viewer, down: SurfaceDown }` or
  `{ type: 'unavailable', message }`, the one sentence that says why the panel
  cannot be drawn now.
- `surfaces.act` takes `{ viewer, up: SurfaceUp, commandId }` and answers
  `{}`. The answer to the action itself comes down in an envelope. It is a
  mutation, and the audit names it by its command id, with the extension, the
  panel and the workspace. Its answer is not kept for a resend: a viewer
  belongs to one connection, so an action sent again on a new connection names
  a viewer that is gone and is dropped.
- `surfaces.reopen` takes `{ viewer, args? }` and answers `{}`. The panel was
  opened again while it shows, so its view starts again from the new args. It
  stays a read, because it changes nothing but what this viewer looks at, and
  sending it twice does no harm.
- `surfaces.saveSecret` takes `{ viewer, secret: { name, sites, value },
  commandId }`, behind its own capability `surface-secrets` and
  `extensions:operate`. It is what a person typed in a SecretField. The server
  saves it into the extension's own secrets, judged as the extension's own
  `set` is, and the worker is never sent it. The client then sends the
  field's `onSaved` as an action, which carries nothing. The name and the
  sites are the ones that the client drew beside the box, so a panel cannot
  show one site and save for another.

Subscribing and unsubscribing are the topic's own, not methods of their own.
The topic machinery already ends a subscription with its connection, checks
the grant again when it changes, holds a connection to a number of
subscriptions, and splits a large frame into chunks. Separate subscribe and
unsubscribe methods would have rebuilt each of those.

**Viewers.** Under one subscription the server keeps one viewer of the panel at
a time, with an id that it makes with `randomUUID` and never uses again. Each
`down` names its viewer. The server ends a viewer and makes a new one when the
panel calls `close()`, when the client cannot keep up, and when the worker
starts again. The first envelope under the new id is a snapshot, which the
reader takes as a fresh start, so the client's subscription stays as it is.
An action or a reopen that names a viewer which is not this connection's
current one is dropped without an answer.

A subscription's actions reach the worker one at a time, in the order that
they came, so a quick second press never overtakes the first. At most 64 wait
behind the one that is running. Past that the viewer ends and a fresh one
starts, as for a client that cannot keep up. Who acts is read from the
connection's grant when an action reaches the worker, not when it arrived, so
a grant that changed while the action waited is the one that counts, and a
grant that is gone drops what waits.

A subscription names a workspace or `null`. The hub refuses a workspace that
does not exist on this server with a sentence. It adds no rule about which
workspaces a grant may see, since a panel's data is the extension's and not a
workspace's. The panel keeps one room for each workspace that it has been
viewed in, so the rooms of one panel are bounded by the number of workspaces
on the server. A room is not forgotten when its last viewer leaves. The SDK
never drops a room's model by itself, and a panel that writes outside its
handlers, or that has no `load`, would lose what it wrote. Forgetting a room
would need the panel to say that it can rebuild it.

**The worker's side of the wire** (`worker-protocol.ts`, `worker-entry.ts`,
`worker-manager.ts`). `registerPanels` in the worker checks
`supports['surface-panels']` and the servers that it is handed, then asks
the server, which refuses a panel that extension.json does not declare with
`"ui": "surface"` and one registered twice, each with a sentence. Over the
IPC, `surface-subscribe`, `surface-reopen` and `surface-receive` are calls
that run as the connection's `ExtensionInvoker`, each with a timeout of 35
seconds. Letting a viewer go is the message `surface-leave`, with no
invocation, since an invocation run as nobody would narrow every call in
flight. The worker sends `surface-down` with the envelope as JSON text, which
the server measures before it parses it, and `surface-close` when the panel
ends a viewer. The worker manager tells the hub when a worker starts and
stops, starts an on-demand worker when a viewer waits for it, keeps it from
being stopped while anyone views one of its panels, and starts a stalled one
again for its viewers.

**The hub** (`src/server/extensions/surfaces/surface-hub.ts`) sits between
the subscriptions and the workers, and applies the limits in section 10.

**The client** (`src/renderer/src/components/extensions/surfaces/`).
`surfacePanelSession.ts` is the one piece of code that every client draws a
surface panel through: a desktop window, a window paired to another machine,
and a browser tab. It subscribes, measures each envelope and reads its shape
before the reader takes it, and sends each action under the viewer id of the
newest envelope that it applied, with a command id of its own. It checks an
action against 64 KiB before sending it, keeps the newest args of a reopen
that comes while there is no viewer and subscribes with them, and
resubscribes through the client after a lost connection. The first envelope
under a new viewer must create the surface. When it does not, or when the
reader refuses it, the session lets the viewer go and shows the panel as
unavailable. From that state the person can try again, which subscribes
afresh. `SurfacePanelView.tsx` draws the
reader's tree with the window's own controls, passes the window's gesture
grant with the press that it was granted to, shows a refusal where the panel
is with no label, and says in one sentence when the panel cannot be drawn.
`SurfacePanelPane.tsx` picks the Studio: the pane's chat's machine, through
the client that the window holds to it, or the window's own Studio for its
own chats. A browser tab's chats are its server's. The pane tab keeps the
args that it was last opened with, so a session that the pane makes again
while the tab shows subscribes with them. The add-tab menu of a pane lists
the panels of that same machine (`machinePanelRows.ts`). A panel of an
extension that only that machine runs is offered and drawn whatever this
window has switched on, since that machine's subscription says whether the
panel is served.

## 10. Authority, and limits

Authority (built):

- A surface is data and never code. Functions come only from the catalogue.
  Anything that leaves the app or changes what the person looks at needs a
  press: `openUrl` is `requiresUserActivation`, and the reader runs it only
  from a press on a pressable control that the window granted a gesture by
  its stationary rule (built, in the reader). The window passes its grant to
  `dispatch` with that press alone (`SurfacePanelView.tsx`).
- Reading a panel needs what reading the extensions needs (`extensions:read`).
  Who acts is built from the connection's grant for each action
  (`src/server/rpc/extension-invokers.ts`), never from what the client says.
  The panel sees `owner` for the person's own windows on that machine, and any
  other client by its id and its name, with the permissions that its grant
  holds now. An action needs `extensions:operate`.
- It does not matter whether a client is a window, a browser tab or a paired
  device. A browser tab holds every scope that a window holds, on this machine
  and over the tailnet. A device paired to read the chats may view a panel,
  and a device paired to operate them may also act on it. A device paired
  only to read is refused an action with a sentence that names it.
- Approval is given on the machine that runs the worker, by its owner, and the
  dialog names the machine.

Limits:

| Limit                                                                                                                                                                                                                                                                                                                                                                                 | Where                                                                                                               | State                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| One message: 512 KiB measured, 50,000 objects and lists, 128 deep                                                                                                                                                                                                                                                                                                                     | `SURFACE_MESSAGE_LIMITS` in `messages.ts`, before anything else reads it; each value is charged before it is queued | Built                                                            |
| 5,000 components in a surface, for `createSurface` and `updateComponents`                                                                                                                                                                                                                                                                                                             | `reader.ts`                                                                                                         | Built                                                            |
| Every path in a message (a binding, a template's path and key, the path of `set`, `toggle` and `clear`, an update's path): at most 1,024 characters and 32 segments                                                                                                                                                                                                                   | `PATH_LIMITS` in `messages.ts`, when a message is applied                                                           | Built                                                            |
| 500,000 steps of work for one view or one action                                                                                                                                                                                                                                                                                                                                      | `SURFACE_DRAW_BUDGET` in `reader.ts`                                                                                | Built                                                            |
| `and` and `or` take at most 64 values; a date pattern is at most 64 characters and 32 parts                                                                                                                                                                                                                                                                                           | the catalogue's function schemas, and `functions.ts` for a bound pattern                                            | Built                                                            |
| A `regex` pattern: at most 256 code points, written out, with no group and no `                                                                                                                                                                                                                                                                                                       | `, of the safe subset; the tested text at most 2,000 characters                                                     | `patterns.ts`, when a message is applied                         | Built |
| 50 levels deep                                                                                                                                                                                                                                                                                                                                                                        | the A2UI package's own limit                                                                                        | Built                                                            |
| The drawn tree's limits (5,000 nodes, 64 deep, 512 KiB)                                                                                                                                                                                                                                                                                                                               | `parseComponentTree`                                                                                                | Built                                                            |
| The data that a viewer holds: 512 KiB measured, 50,000 objects and lists, 128 deep                                                                                                                                                                                                                                                                                                    | `reader.ts`, after each envelope                                                                                    | Built                                                            |
| A shared model of 448 KiB measured, 40,000 objects and lists, 100 deep; a view of 32 KiB; one envelope to each viewer every 50 ms, of at most 256 messages                                                                                                                                                                                                                            | `SURFACE_PANEL_LIMITS` in `panel.ts`                                                                                | Built                                                            |
| At most 64 pending edits                                                                                                                                                                                                                                                                                                                                                              | `reader.ts`                                                                                                         | Built                                                            |
| One envelope down: 1 MiB of JSON, measured as text before it is parsed, in the server and again in the client. A full snapshot (a 448 KiB model, a 32 KiB view and the layout) fits                                                                                                                                                                                                   | `STUDIO_SURFACE_LIMITS.downBytes`; `surface-hub.ts`, `surfacePanelSession.ts`                                       | Built                                                            |
| One action up: 64 KiB of JSON, refused at the door as `too_large`. An action carries a name and a small context, never a document                                                                                                                                                                                                                                                     | `STUDIO_SURFACE_LIMITS.upBytes`; the method's params                                                                | Built                                                            |
| A refusal's sentence: 1,024 characters. Messages in one envelope: 256, the reader's own limit                                                                                                                                                                                                                                                                                         | `STUDIO_SURFACE_LIMITS`                                                                                             | Built                                                            |
| `args`: 8 KiB of JSON and 32 deep, what `openPanel` takes                                                                                                                                                                                                                                                                                                                             | `STUDIO_SURFACE_LIMITS.argsBytes`                                                                                   | Built                                                            |
| 32 surface panels followed by one connection. One window draws a panel for each pane tab that shows one, and no layout shows this many                                                                                                                                                                                                                                                | `subscriptionsPerConnection`                                                                                        | Built                                                            |
| 64 viewers of one panel, over every connection and workspace. The worker works out each change once for each viewer, so this bounds its work for one change                                                                                                                                                                                                                           | `viewersPerPanel`                                                                                                   | Built                                                            |
| 32 envelopes or 2 MiB waiting for one viewer. Past either, what waits is dropped and the viewer starts again from a fresh snapshot, so a slow client never holds more than a snapshot's worth                                                                                                                                                                                         | `queuedEnvelopes`, `queuedBytes`                                                                                    | Built                                                            |
| A panel that ends its own viewer more than 8 times in 60 seconds is stopped with a sentence rather than looped. Only the panel's own closes count. It starts again once 60 seconds have passed, or when the person tries again                                                                                                                                                        | `surface-hub.ts`                                                                                                    | Built                                                            |
| A connection's own queue: a fresh viewer starts only while the connection holds less than half of its 1,024 frames and 4 MiB, with room for a full envelope. An envelope that would pass half ends the viewer and starts a fresh one when there is room, before the connection would have to start again itself. While the fresh one waits for room, the client is told in a sentence | `surface-hub.ts`, `backlog()` in `studio-rpc-connection.ts`                                                         | Built                                                            |
| 64 actions waiting behind the running one, for one viewer                                                                                                                                                                                                                                                                                                                             | `waitingActions`                                                                                                    | Built                                                            |
| Capped lists, with a lane stating its real count                                                                                                                                                                                                                                                                                                                                      | the author caps a list; a Lane binds `count`, which a move keeps right                                              | Built in the reader; the cap is a rule for authors, in the guide |

An envelope that is too large, or that is not one, ends the viewer, and the
client is told in one sentence. The subscription then waits until the worker
starts again, or until the person tries again. When a subscribe fails or runs
out of time, the hub tells the worker that the viewer has gone, unless the
worker has stopped.

A message is measured before the A2UI package validates it because that
validation runs on zod 3.25, which has a published advisory about exhausting
memory while it validates oversized constrained collections, with no fix for
zod 3. The size gate bounds what it is given.

The safe subset of patterns is literals, escapes, character classes,
anchors, and quantifiers on a single one of these. It has no groups of any
kind and no alternation (`|`), because a backtracking matcher can take
exponential time over either: `(a|aa)` written 42 times in a row, with no
quantifier at all, ran for more than a minute against a hundred letters. It
also has no reference back to a group. What is left can backtrack only
through its quantifiers, so the subset limits how many ways they may divide
the text to what two unbounded quantifiers allow. Three in a row, as in
`a*a*a*b`, take seconds on 2,000 letters. The cost of a test is therefore
known before it runs, and it is charged to the budget.

## 11. The phone (built)

The phone draws a surface panel with its own controls, from the same reader
and the same session that a window and a browser tab use.

**The reader.** The phone runs the shared reader (`packages/surface-reader`),
which is `@a2ui/web_core` underneath. The package is pinned in
`mobile/package.json` at the version that the reader is built against. The
phone's bundler finds a package's dependencies in the phone's own
`node_modules` (`mobile/metro.config.js`), and the phone's type check finds
them there too. The A2UI root entry was checked for the phone on 2026-12-07:
its import graph holds nothing of `lit`, the DOM or `window`, and the phone's
own Babel preset and Hermes compiler compile the whole graph, including the
regular expressions with Unicode property escapes that it builds at load time.
`structuredClone`, which Hermes lacks, is called in one place inside a `try`
with a harmless fallback.

**What is shared.** The session that subscribes to `surfaces.panel`, feeds the
reader and sends each action (`packages/surface-reader/src/session.ts`) is the
one that the window uses, with each client's own words and command ids handed
in. The tree half of the stationary rule (`stationary.ts`) is shared as well.
Each client measures where its own controls sit on screen.

**Where the phone shows panels.** A chat's page lists the surface panels of
the desktop's extensions, read from `extension.contributions` each time the
page opens. Opening one pushes a screen that subscribes with the chat's
workspace on the desktop, as the window's pane does for its workspace. The
list is empty when the desktop serves no surface panels, and when the
pairing's grant does not reach extensions.

**What a viewer may do.** It comes from the pairing's grant, never from being
a phone. A device paired to read the chats holds `extensions:read`, so it
sees and opens a panel, and the worker refuses its actions with a sentence
that names it. A device paired to drive the chats holds `extensions:operate`,
and its actions run. Presses and edits go up as every client's do: numbered,
under a command id, with the revision that the phone had drawn, and the
reader draws an edit ahead while the worker has it.

**The controls.** Each component of catalogue 7 has a view of its own
(`mobile/src/features/panels/surface/`), and a registry ties the list of drawn
components to the views, so the type check fails when one is missing. A
component that the phone does not know, such as one that a newer catalogue
adds, is drawn as one sentence that names it. To draw a new component, add
its name to `PHONE_DRAWN_COMPONENTS`, write its view and add it to the
registry. Where a phone works differently from a window, the phone's own way
is used:

- A Menu, a Select, a Drawer and a card's or row's context menu open as sheets
  from the bottom edge. A long press opens a context menu, and a screen reader
  offers it as one of the row's actions.
- A board's card is moved by holding it until it lifts and then dragging it.
  The board scrolls sideways when the card is held at its edge. A card that
  is held and let go without moving opens its menu, which ends with "Move to"
  each other lane. A screen reader moves a card one step at a time, as the
  window's Alt and an arrow key do, and hears where it landed.
- A table row and a tree item are selected by a tap and acted on by a long
  press, as a double-click does in the window. A tap in a table that takes
  several rows adds or removes that row.
- A DateTimeInput steps its day back and forth and takes a typed time of day,
  with the schedule editor's rules.
- An AgentPicker opens the phone's own model picker over the desktop's list of
  runtimes, with only the effort levels that a chat runs.

**What the phone does not do.** A Textarea's `onSubmit` is not reached, since
the phone's return key starts a new line. A panel's `openFile` does nothing,
since the phone has no editor to bring a file forward in. A panel's own images
are drawn as empty frames, as in the window. A web address is opened in the
system browser after the person is asked, and "Always allow" is kept until the
app quits.

## 12. What is removed (built)

Nobody uses extensions yet, so there is no transition.

- The components panel kind that ran JSX in a hidden frame is removed, with
  its runtime, its persisted atoms, its own images, its shots and scenarios,
  and its testing kit (`mountPanel`, `defineCheck`). The catalogue's
  definitions, its checker and the window's controls stay, since the reader
  draws with them.
- `ui: "html"` stays as a desktop-only kind for custom file editors, and for a
  panel that says that it is desktop-only. Only the desktop's own window draws
  a frame (`drawsExtensionFrames`): a browser tab, a paired window and the
  phone list surface panels only. Nothing portable depends on it. The web
  listener's route for a browser tab's frame (`frame-route.ts`) is still
  there, though no client uses it.
- Sprint Engine and Reviews are ported to surfaces, in their own repositories.

## 13. The worker's side (built)

`@builddog/extension-sdk/surfaces` is what a worker writes a panel with.

- **The layout.** One builder for each component of the catalogue
  (`components.ts`, generated from the catalogue's A2UI document by
  `test/surface-builders.codegen.ts` through the drift test), and JSX for the
  same builders (`jsx-runtime.ts`, no React and no DOM). `bind(path)`,
  `each(path, key, item)`, `call(name, args)`, `action(name, { context })`,
  and `set`, `toggle` and `clear`. `compileLayout` turns a layout into the flat
  list, and reports the names of the actions that it sends (`events`), each
  with the first component that sends it. `definePanel` and `setLayout` throw
  when the layout sends an action that has no handler. Ids derive from where a component stands (`root`, `root_0`,
  `root_0_item`), since the A2UI package takes only a UAX #31 identifier as an
  id, and an author's `id` must be an identifier too. A Lane and a BoardCard
  take `laneId` and `cardId`. Every refusal names the component and its id
  (`SurfaceLayoutError`). Besides the catalogue, it refuses what the reader
  would refuse of an overlay: an `open` that is not bound under `/view`, an
  `onClose` or `onOpenChange` that is a client function rather than an event
  or nothing, and an overlay with a bound `open` inside a template's item.
- **The panel.** `definePanel({ id, layout, load, view, leave, actions })` answers
  `{ id, server, model(workspaceId), setLayout(layout), view(viewerId),
views(workspaceId), viewers(), settled(), forget(workspaceId) }`.
  `leave(viewer)` is called once for each viewer that went, after it left
  `viewers()`. A subscribe that was cancelled or whose snapshot failed was
  never a viewer, so it is not told of.
  `forget` drops the model of a workspace that nobody views, and the panel
  never drops one by itself. A model has `read`,
  `write(path, value)`, `remove(path)`, `replace(value)`, `update(recipe)`
  and `ready()`. A panel with a `load` refuses a write until `ready()`, or
  the first viewer's subscribe, has loaded the model, since the load would
  replace what was written before it.
  A surface's id is `<panel>@<workspace>`, or the panel's id for a panel in no
  workspace.
- **Registration.** `MainHost.registerPanels(panels)`, behind the capability
  `surface-panels`. The fake host and Studio's own host both check that each
  is declared with `"ui": "surface"`, and refuse one registered twice. The
  worker process serves the panels (section 9).
- **The manifest.** A panel with `"ui": "surface"` has no `entry` and needs
  `main`. Studio skips such a panel wherever it serves an entry or draws a
  frame, and its pane tab draws it through the surface reader.

**The seam** that the host implements, `SurfacePanelServer`:

```ts
type SurfaceViewer = {
  id: string
  workspaceId: string | null
  agentId?: string // the agent whose chat was in front when the panel was opened
  args?: JsonValue
  invoker: SurfaceInvoker
  send(down: SurfaceDown): void
  close(): void // the panel ends this subscription; the host subscribes the viewer again under a new id
}
type SurfacePanelServer = {
  readonly id: string
  subscribe(viewer: SurfaceViewer): Promise<void> // sends createSurface (shared model and this view), then updateComponents
  reopen(viewerId: string, args: JsonValue | undefined): Promise<void>
  receive(viewerId: string, up: SurfaceUp, invoker: SurfaceInvoker): Promise<void> // resolves once handled; a viewer's actions in order
  unsubscribe(viewerId: string): void
}
```

Every message down goes to one viewer, since each carries that viewer's own
`appliedEdit`; the host may carry identical messages to several viewers
together. The host hands over the invoker, the client and what it holds now,
with each action, so that a grant taken back counts from the next action. An
action needs `extension:operate` from that invoker unless the client is the
owner's own window, and its handler runs as that invoker. The transport (the `surfaces.*`
methods, section 9) only carries these calls: it subscribes and unsubscribes
for each panel and workspace, carries `SurfaceDown` to one viewer, and carries
`SurfaceUp` up.

**A subscription gets one snapshot, and never a second.** If the panel sent a
second `createSurface` to a live viewer, an action that was queued or on its
way before it would be answered under the reader's new count. The reader
would then refuse every envelope, and the worker would ignore the reader's
new actions as replays. So when the panel must start a viewer again, it ends
the subscription instead, and calls the viewer's `close()`. The host then
subscribes the viewer again under a new id, which sends a fresh snapshot.
The panel does this when a viewer's `send` throws (and it calls `close()`
inside a try), and when a new layout would take the viewer's reader past the
5,000 component ids that it holds, counting every id sent since its
snapshot. An action of the old subscription, queued or late, is neither
handled nor answered. The headless viewer of the testing kit subscribes again
on `close()`, as the server does, under the ids `<id>~2`, `<id>~3` and so on.

**The testing kit.** `openSurface` in `@builddog/extension-sdk/testing` is a
headless viewer. It subscribes through the fake main host (or to a panel
directly), applies what comes down to the real reader, draws the reader's tree
in the kit's test window (`testing-window.ts`), and sends
the reader's actions up. A press that a test makes is granted a gesture, as a
person's press on a still control is, so `openUrl`, `openChat` and `openFile`
run and are recorded. `check` opens each surface panel the same way, once for
each scenario in `<panel id>.check.ts` beside the worker. When a closed
overlay is drawn as a placeholder because a required prop is not valid, the
viewer says so in a sentence, and `check` reports it.

The kit gets the reader **bundled**: the SDK's build bundles
`packages/surface-reader` with `@a2ui/web_core` and its dependencies inlined
into `dist/surface-reader.js` (about 940 KB, not minified), with their notices
in `dist/surface-reader.licenses.txt`. Only `testing-surfaces.ts` loads it,
by a dynamic import, and the kit describes the reader with its own types, so
nothing of the A2UI package becomes the SDK's API. The cost is the size of the
package and a build step. The other way, shipping the reader as a dependency,
would put `@a2ui/web_core` and zod 3 in every author's dependency tree and let
their versions drift from the pinned one. In this repository the kit loads
the reader from its source.

## 14. What building the worker's side settled

- **Lane and BoardCard identity**: `laneId` and `cardId` in the data form. The
  proof and the template draw real boards, and place a moved card by
  `beforeCardId`.
- **`equals` and `includes`**, beside `not`, compare on the client and change
  nothing. Each pair of values compared is charged to the draw budget. With
  them a row reads the viewer's own data, and one drawer outside the list
  shows the chosen item live from the shared model.
- **Every action is answered**, so a refusal always has somewhere to go.
- **The worker writes `/view` at any time**, and can open a drawer in answer to
  an action.
- **A required prop of a closed overlay must still be valid.** It stays a rule
  for authors: the guide says so, and the headless viewer and `check` say so
  in a sentence when they see a closed overlay drawn as a placeholder.
  `compileLayout` cannot tell, since the values come from data.
- **JSX in a worker that loads from source** is not built. Studio loads a
  worker with Node's own type stripping (`installTypeScriptHooks` in
  `source-hooks.ts`), which has no JSX transform. Compiling JSX there would
  put sucrase into the worker's bundle and into the copy of the SDK that the
  app lends a worker, which leaves the SDK's dependencies out on purpose, and
  `check` and `test` would need the same transform for the surfaces' import
  source. That is not cheap, so a worker that loads from source uses the
  builders, and JSX works in a bundled worker and in tests.

## 15. What building the wire settled, and what is open

Settled:

- **A topic, not subscribe and unsubscribe methods** (section 9).
- **A viewer id is the server's.** The client never names one of its own, so
  it cannot act as another client's viewer, and a late action from before a
  fresh start finds no viewer to reach.
- **An envelope crosses the IPC as text.** Node's advanced serialization
  would rebuild an object before the server could measure it, so the worker
  sends the JSON text, and the server measures it, then parses it. The IPC
  message that carries the text is itself rebuilt by Node before the server
  sees it. That is accepted: a worker is the extension's own process, which
  the owner approved, and Node bounds what one message may hold.
- **The template is offered.** The New chat door's ideas and the
  `extension.create` tool offer `surface-panel` again.
- **The proof.** `src/server/studio-server.extensions.test.ts` scaffolds the
  template on a standalone server and draws its panel from two owner windows,
  a browser tab and two apps that hold the scopes of paired devices. It covers
  a move seen in both windows, a move from the tab and one from the device
  that may operate the chats, each seen in the other window, a refusal, the
  device that may only read refused with a sentence, a workspace that does not
  exist, an action and an envelope that are too large, and a switch off and on
  and a killed worker, each followed by a fresh snapshot. `SurfacePanelView.test.tsx` draws a real
  panel through the session that every client uses.
- **The app's tools for extensions are every server's.** `extension.list`,
  `extension.status`, `extension.create`, `extension.guide`, the dev loop
  (`extension.dev.*`), `extension.install` and `extension.update` are composed
  by the module kernel of each server that hosts extensions
  (`src/server/extensions/extension-agent-tools.ts`), over that server's own
  extensions, development folders and disk. The desktop's server uses the same
  composition. An agent sees a surface panel with `extension.dev.panel`
  (`src/server/extensions/surfaces/surface-check-tools.ts`): a headless viewer
  on the server, through the surface hub, the surface reader and the SDK's
  headless window, which needs no window and acts as the caller. A paired
  device names the extension by its key, never a folder's path, and the panel
  judges it by its own grant and client id, as over `surfaces.panel`. The
  viewer paces what it types, so the hub's bound on waiting actions never
  loses text, and it bounds what it answers. The proof is
  the last test in `src/server/studio-server.extensions.test.ts`: an agent on
  a standalone server creates a project from `surface-panel`, loads it from
  its folder, is refused the panel until the person approves it, draws and
  changes the panel, and installs the extension, which then waits for the
  person.

Open:

- **A paired device cannot change which extensions run.** Installing,
  approving, switching and removing an extension are for the owner's own
  windows and browser tabs. Approval runs a third party's code on the
  machine, so opening it to a device needs a pairing choice of its own.
- **Images.** A surface panel's own images are not drawn yet: the window's
  `readImage` answers nothing for a surface.
- **A remote extension that this window does not run.** Its press that opens a
  chat or a file does nothing, since the window has no host of the extension
  to route it through.
- **Opening a panel on a screen from a server with no window.** `extension.open`
  and an extension's own `openPanel` show a panel in a window of the machine
  that the server runs on, which only the desktop's server has. A standalone,
  WSL or SSH server does not offer `extension.open`, and an extension's
  `openPanel` there opens nothing. Asking the clients that follow that server
  to open the tab needs a push that a client answers, and a rule for which
  client opens it.
- **The CLI's dev loop on a server that is not the desktop's.** `npm run dev`
  in a project finds BuildDog by `--data-dir`, by
  `BUILDDOG_USER_DATA_DIR`, or by the desktop app's own data folder, so on
  another server it needs the server's data directory named. The agent's own
  `extension.dev.*` tools need nothing: a save in a registered folder is read
  again by the server that watches it.

## 16. Surfaces that a chat's agent draws (built)

A chat's agent draws a surface in its own chat with BuildDog's MCP tools
(`src/server/agent-surfaces/agent-surface-tools.ts`), which every server
composes, so an agent on a WSL distribution or an SSH machine draws in its
chat there:

- `surface.show` draws a surface. Each press on it is held for the agent as
  its next message, through the chat's scheduled messages: sent once its turn
  ends, at once when it is not in one, and starting a turn in a chat that has
  ended.
- `surface.ask` draws a surface and waits for the first press, which answers
  it. The call returns the action's name, its context and the pressed
  control's text. It waits for five minutes by default and ten at most. Given
  only the surface's id, it waits again. An answer that comes after the agent
  stopped waiting reaches it as its next message.
- `surface.update` replaces components by id, and replaces or patches the data.
- `surface.close` stops a surface taking presses. It stays readable.
- `surface.check` checks a surface without showing it, and lists the props of
  the components that it names.

A surface is the same A2UI 1.0 as a panel's, for the same catalogue, and it is
checked by the same reader that every client draws it with
(`agent-surface-check.ts`). Its data is held to the limits of a panel's shared
model. Nothing checks it a second way. A refusal names the component and the
prop, and adds what the catalogue has: its components for an unknown one, and
a component's props for a prop that it does not take. The tools' descriptions
carry the format and the components' names, and a chat that has BuildDog's
tools is told in one line of its instructions when to draw a surface rather
than a ```visual block (`SURFACES_INSTRUCTION`).

The surface is a record of its chat, kept in the data folder's database
(`agent_surfaces`, one row per surface by the chat and the id that the agent
gave it, the newest 2,000 kept). Every client that follows the chat draws the
same surface, after a reconnect, on a paired machine and in a browser tab. A
client follows one with `agentSurfaces.surface` (`conversation:read`) and
presses it with `agentSurfaces.act` (`conversation:operate`, as a send in the
chat is). The envelopes are a panel's, and a `state` push beside them says
whether the surface takes presses. A client that may only read the chat sees
the surface still.

In the transcript the call is a card (`AgentSurfaceCard.tsx`), drawn from the
registry of what a transcript draws for the person (`transcriptCards.tsx`).
The card finds its surface by the id in the call's input, so it is drawn while
the call still runs, and a surface that the Studio does not have yet is drawn
as soon as it does. The phone draws the call as its plain step.

Not built: a picture of a surface before it is shown (`surface.check` answers
with a text outline, which every server can give, rather than a picture, which
needs a window), a shorter nested form for writing a surface, and a measure of
how often an agent's first surface is drawn on the first try.
