# Extension surfaces: panels that a server owns and every client draws

Status: **being built**. Each section says what is built and what is not yet
built. The parts that are built are the catalogue's data form and the reader
that every client runs; the rest is the plan that later changes build to.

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
a catalogue component. The canvas and the browser stay built in.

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

| Missing from A2UI 1.0 | What we add | State |
| --- | --- | --- |
| List items are keyed by position. | A template names a `key`, and the reader keys items by it. | Built |
| No function to set a path, and no conditional visibility. | `set`, `toggle` and `clear`, and `visible` on every component. | Built |
| No ordering or acknowledgement: a late update overwrites a local change. | Revisions and numbered edits (section 7). | Not yet built |
| No array insert or move. | Lists change by replacing the array, so lists stay small and a board keeps one array per lane. | A rule for authors |
| Nothing about several clients viewing one surface. | The shared model and the view model (section 6). | Not yet built |
| No React Native renderer. | The phone's renderer is ours (section 11). | Not yet built |

## 3. The catalogue in its data form (built)

There is one catalogue, the components catalogue in
`packages/extension-sdk/src/components/catalog.ts`. Its data form is written
from the same table by `packages/extension-sdk/src/components/surface-catalog.ts`.

- **Its id is `builddog/catalog/7`** (`COMPONENT_CATALOG_ID`). A2UI matches a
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

| Function | Arguments | Returns |
| --- | --- | --- |
| `set` | `path`, `value` | nothing; writes the viewer's own copy of the data |
| `toggle` | `path` | nothing; flips a boolean, and a missing value becomes true |
| `clear` | `path` | nothing; removes the value |
| `required` | `value` | a check: not null, not empty text, not an empty list |
| `regex` | `value`, `pattern` | a check: the whole value matches a pattern of the safe subset (section 10) |
| `length` | `value`, `min?`, `max?` | a check |
| `numeric` | `value`, `min?`, `max?` | a check |
| `email` | `value` | a check |
| `and`, `or` | `values`, at most 64 | a boolean |
| `not` | `value` | a boolean |
| `formatString` | `value` | text with each `${path}` replaced by a text, a number or a boolean; a call, an object or a list is left empty |
| `formatNumber` | `value`, `decimals?`, `grouping?` | text in the viewer's language |
| `formatCurrency` | `value`, `currency`, `decimals?`, `grouping?` | text in the viewer's language |
| `formatDate` | `value`, `format` | text, by a pattern of y, M, d, E, H, h, m, s and a, at most 64 characters and 32 parts |
| `pluralize` | `value`, `other`, and `zero`, `one`, `two`, `few`, `many` | text |
| `openUrl` | `url` | nothing; opens an https, http or mailto address, and only from a press |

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
  onAction(message) {},   // an event for the worker
  openUrl(url) {},        // after a press only
  locale: 'en',           // for the format functions
  timeZone: undefined,    // the machine's own
  now: Date.now,          // stamps each action
})
reader.apply(messages)    // one message or a list: { ok: true } or { ok: false, error: sentence }
reader.view()             // the tree for ComponentsView, already checked by parseComponentTree
reader.dispatch(callback, args, { edit, gesture })  // ComponentsView's dispatch, and the window's grant
reader.read('/path')      // the viewer's copy of the data
reader.subscribe(listener)  // called after anything that changes the view
reader.surfaceId
reader.dispose()
```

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
- **It draws one catalogue.** A `createSurface` that names any catalogue but
  `builddog/catalog/7` is refused with a sentence.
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
  `checked`, a Collapsible's `open`, a Table's or a Tree's `selected`, and an
  AgentPicker's `cli`, `model` and `effort`, and no other prop of it), the
  reader gives the control a
  change callback that writes the new value into its data model at once and
  sends nothing. If the author also gave the change prop an action, it runs
  after the write, so its context sees the new value.
- **Edits are acknowledged at once.** The window's edit protocol
  (`componentValue.ts`) holds what the person typed until a render says that the
  edit was handled. The reader applies an edit when it receives it, so every
  render tags the control's `$edit` with the newest edit it has applied.
- **An event becomes one action message** for the worker:
  `{"version": "1.0", "action": {"name", "surfaceId", "sourceComponentId",
  "timestamp", "context", "userMessage"?}}`, with the context resolved against
  the data at the item where it was pressed. What a control itself reports (a
  Board's move, a Table's sort, a Tree's item) is put in the context as
  `$event`.
- **Drawing only reads.** Building the tree evaluates bindings, checks and
  formats, and never calls the host or writes the data model. A function that
  changes something runs only while an action runs, and a message that calls
  one outside an action is refused when it is applied.
- **A function call in an action runs in the reader.** `set`, `toggle` and
  `clear` write its data model, and `openUrl` calls the host's `openUrl`.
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

Tests: `packages/surface-reader/test/reader.test.ts`, and
`src/renderer/src/components/extensions/components/surfaceReaderView.test.tsx`,
which draws a surface with the window's own `ComponentsView`, types into it and
presses it.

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

| Basic | Ours |
| --- | --- |
| `Text` | `Text`; `caption` is muted small text; a literal text that starts with `#`, `##` or `###` is a `Heading` |
| `Row` | `Row`; `spaceBetween` is `between` |
| `Column` | `Stack` |
| `List` | `Stack`, or `Row` when it is horizontal |
| `Card` | `Card`, its `child` as its children |
| `Tabs` | `Tabs`, with a `Tab` for each tab |
| `Divider` | `Separator` |
| `Button` | `Button` with its child Text's text; `IconButton` when its child is an Icon; `primary` is solid and accent, `borderless` is ghost |
| `TextField` | `Input`, or `Textarea` for `longText`; `obscured` is a password |
| `CheckBox` | `Checkbox` |
| `ChoicePicker` with one choice | `RadioGroup` |
| `Slider` | `Slider`, its `steps` as a `step` |
| `Icon` | `Icon`, by `BASIC_ICONS`; any other name in our spelling, which draws the neutral mark |

What cannot be mapped is drawn as a muted line of text that says so:

- `Image`, `Video` and `AudioPlayer`: our catalogue draws only an
  extension's own image files, and no media from an address.
- `Modal`: a dialog that opens from its trigger needs the overlays' open state
  as the view's own data, which is not yet built.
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

## 6. The shared model and the view model (not yet built)

- The worker holds one **shared model** for each panel and workspace: the
  tasks, the reviews, the counts.
- Each viewer has its own **view model** under `/view` in the surface's data:
  which drawer is open, drafts in a form, the selection. The server sets it when
  the surface is created (this is where the argument of `openPanel` arrives)
  and does not write it afterwards, except in answer to that viewer's own
  action.
- A viewer subscribes and receives `createSurface` with the layout and a
  snapshot at a revision, then `updateDataModel` messages. Two windows on one
  board see each other's changes and keep their own drawers.

What is built: `set`, `toggle` and `clear` write only the viewer's own copy, so
an author can keep `/view` local today. Nothing yet stops the worker writing
`/view`, and nothing yet scopes an update to one viewer.

## 7. Revisions and numbered edits (not yet built)

- Every data update from the server carries the shared model's revision, and
  the number of the last edit that it has applied from that viewer.
- A component that changes shared data locally (a board move) records a pending
  edit with a number, applies it to its copy at once, and sends the action with
  that number.
- When an update arrives, the client applies it to the server's copy and then
  replays its pending edits that the server has not applied yet. So a late
  update cannot undo a move.
- The worker answers each edit: applied, or refused with a sentence. A refused
  edit is dropped, the card goes back, and the sentence is shown.

**The revision and the edit number travel beside the A2UI message, not inside
it.** The A2UI package validates each envelope strictly: an `updateDataModel`
or an `action` with a field that the protocol does not define is refused. So
the wire's envelope (`surfaces.*`, section 9) carries `{ revision,
appliedEdit, message }` from the server, and `{ edit, message }` from a
viewer. The seam in the reader is `applyOne` in `reader.ts`, where a pending
edit would be replayed over the server's update, and `dispatch`, where an
edit's number is known.

Until this is built, a server update to a path overwrites a local write to the
same path.

## 8. Local behaviour belongs to the component

A panel is data, so it cannot script a gesture. Each interactive component has
its behaviour defined once in the catalogue and built once in each renderer.

- **Inputs, Select, DateTimeInput and the AgentPicker** (built): two-way bound,
  as section 4 says. The picker lists the runtimes of the surface's server: not
  yet built, since the window lists its own today.
- **Board** (not yet built): the client reorders its own copy of the lanes
  while a card is dragged, and reports one action on release with the card,
  the lane it left, the lane it entered and its new index. Today `onMove` is
  sent as an event whose `$event` is the move, the reader acknowledges it at
  once, and the card is drawn where the data says.
- **Drawer, Dialog, Menu** (not yet built): whether one is open is a path in
  the view's own data, and opening and closing write that path locally. The
  window can always close a dialog. Today an author binds `open` and gives
  `onClose` a `set` call, which works but is not enforced.
- **Links and files**: `openUrl` is built and needs a press. Opening a chat and
  opening a file at a line are not yet built.

## 9. The wire and the clients (not yet built)

- `surfaces.*` on the Studio protocol, behind a capability: list an
  extension's panels, subscribe to one for a workspace, send an action,
  unsubscribe. An older peer says in words that it cannot draw the panel.
- A pane tab draws a panel of the machine that the chat runs on, through the
  window's connection to that machine.
- The reader runs in each client, because local writes need the data model
  there.

## 10. Authority, and limits

Authority (not yet built beyond the reader):

- A surface is data and never code. Functions come only from the catalogue.
  Anything that leaves the app or changes what the person looks at needs a
  press: `openUrl` is `requiresUserActivation`, and the reader runs it only
  from a press on a pressable control that the window granted a gesture by
  its stationary rule (built, in the reader). The window's side, which passes
  its grant to `dispatch`, is built with the client that draws surfaces.
- An action reaches the worker as the viewer's connection, through the same
  permission gate as a tool call. A paired device or a browser tab has exactly
  its grant.
- Approval is given on the machine that runs the worker, by its owner, and the
  dialog names the machine.

Limits:

| Limit | Where | State |
| --- | --- | --- |
| One message: 512 KiB measured, 50,000 objects and lists, 128 deep | `SURFACE_MESSAGE_LIMITS` in `messages.ts`, before anything else reads it; each value is charged before it is queued | Built |
| 5,000 components in a surface, for `createSurface` and `updateComponents` | `reader.ts` | Built |
| Every path in a message (a binding, a template's path and key, the path of `set`, `toggle` and `clear`, an update's path): at most 1,024 characters and 32 segments | `PATH_LIMITS` in `messages.ts`, when a message is applied | Built |
| 500,000 steps of work for one view or one action | `SURFACE_DRAW_BUDGET` in `reader.ts` | Built |
| `and` and `or` take at most 64 values; a date pattern is at most 64 characters and 32 parts | the catalogue's function schemas, and `functions.ts` for a bound pattern | Built |
| A `regex` pattern: at most 256 code points, written out, with no group and no `|`, of the safe subset; the tested text at most 2,000 characters | `patterns.ts`, when a message is applied | Built |
| 50 levels deep | the A2UI package's own limit | Built |
| The drawn tree's limits (5,000 nodes, 64 deep, 512 KiB) | `parseComponentTree` | Built |
| 512 KiB for a shared model, and a rate limit on updates | the worker API | Not yet built |
| Capped lists, with a lane stating its real count | the worker API | Not yet built |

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

## 11. The phone (not yet built)

The A2UI package's root entry was checked for the phone on 2026-12-07:

- Its static import graph holds the package, `@preact/signals-core`, zod 3 and
  `zod-to-json-schema`, and nothing of `lit`, the DOM or `window`.
- Lowered by the phone's own Babel preset and compiled by the phone's own
  Hermes compiler (`hermes-compiler` 0.14.1), the whole graph compiles. The
  regular expressions it builds at load time with Unicode property escapes
  (`\p{XID_Start}`, `\p{XID_Continue}`) compile in Hermes too.
- Not proven without running it on a device: `Object.hasOwn` at run time, and
  the start-up cost of about 800 KB of bytecode. `structuredClone`, which
  Hermes lacks, is called in one place inside a `try`, with a harmless
  fallback.

So the phone is expected to run the same reader. It will need `@a2ui/web_core`
in `mobile/package.json`, since the phone's bundler resolves a package's
dependencies from the phone's own `node_modules`. If it does not run there, the
phone gets a small reader of its own (the flat list, pointers, templates,
functions and checks), tested against the same fixtures.

## 12. What is removed (not yet done)

Nobody uses extensions yet, so there is no transition.

- The components panel kind that runs JSX in a hidden frame is removed, with
  its runtime. The catalogue's definitions, its checker and the window's
  controls stay.
- `ui: "html"` stays as a desktop-only kind for custom file editors, and for a
  panel that says that it is desktop-only. Nothing portable depends on it.
- Sprint Engine and Reviews are ported to surfaces.
