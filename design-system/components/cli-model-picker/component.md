# Agent and model picker

The control that chooses which agent runtime works, on which model, and at
which effort. A runtime is an agent CLI the app can drive (Claude Code, Codex,
Cursor, OpenCode and the others it integrates with). Extracted from the shipped
`CliModelPickerButton` and `CliModelPopoverSurface`
(`src/renderer/src/components/ui/CliModelPicker.tsx`).

**Why it is in the system now.** From 2026-08-05 this picker was on the list of
primitives the system deliberately left out, because it encodes a product
decision: which runtimes exist and how their models are grouped. The owner
reversed that on 2026-12-06. An extension that asks a person to choose an agent
must use the app's real picker, never a native select or a list of its own, so
the picker has to be a published, specified surface. The product decisions
stay where they were: the list of runtimes, their models, the grouping of a
model's context-window variants into one row, and what an effort level means
all come from the app's runtime catalogue. This entry specifies the surface
that shows them.

A runtime is **one control, everywhere** (owner, 2026-07-30). The effort and
the context window are properties of the model just picked, so they live on the
surface's foot, not on a second control beside the trigger.

## Anatomy

| Part            | Class                              | Required                                                                                                                                          |
| --------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trigger         | `.ds-trigger.ds-cli-model-trigger` | yes — a [trigger button](../trigger-button/component.md) at the 32px step                                                                         |
| Trigger mark    | `.ds-cli-model-trigger-mark`       | yes — the runtime's mark, `icon.size.sm`, `text.muted`                                                                                            |
| Trigger value   | `.ds-trigger-value`                | yes — the model's name, else the runtime's; truncates                                                                                             |
| Trigger chevron | `.ds-trigger-chevron`              | yes — `text.disabled`, `aria-hidden`                                                                                                              |
| Surface         | `.ds-cli-model-picker`             | yes — inside a [popover](../popover/component.md) with `role="dialog"`                                                                            |
| Rail            | `.ds-cli-model-rail`               | yes — `role="radiogroup"`, vertical, a `border.subtle` hairline on its right                                                                      |
| Rail button     | `.ds-cli-model-rail-button`        | yes — one per runtime, `role="radio"`; the recent entry leads when the host passes recent setups, then the starred entry when anything is starred |
| Search row      | `.ds-cli-model-search`             | yes — a glyph and the search field                                                                                                                |
| Search field    | `.ds-cli-model-search-input`       | yes — `role="combobox"`, the surface's one focus home                                                                                             |
| Group note      | `.ds-cli-model-note`               | no — a host's quiet line over one runtime's rows                                                                                                  |
| List            | `.ds-cli-model-list`               | yes — `role="listbox"`, a [scroll area](../scroll-area/component.md)                                                                              |
| Model row       | `.ds-cli-model-row`                | yes — `role="option"`                                                                                                                             |
| Row mark        | `.ds-cli-model-row-mark`           | yes — the row's runtime mark                                                                                                                      |
| Row name        | `.ds-cli-model-row-name`           | yes — `--mono` for a model nothing labelled                                                                                                       |
| Row id          | `.ds-cli-model-row-id`             | no — the mono second line                                                                                                                         |
| Row setup       | `.ds-cli-model-row-setup`          | on a recent row — its settings in words                                                                                                           |
| Row note        | `.ds-cli-model-row-note`           | no — "Not listed" for a remembered model the catalogue dropped                                                                                    |
| Key hint        | `.ds-cli-model-key`                | on the first nine rows — seen only while the key is held                                                                                          |
| Star button     | `.ds-cli-model-star`               | on every row but a recent one — the row's one control                                                                                             |
| Foot            | `.ds-cli-model-foot`               | when the model has an axis — the context window, the effort, a host's permission control                                                          |

### Trigger

A trigger button at the 32px step, so it sits level with the fields and buttons
around it in a form. Its face is the runtime's mark, then the model's name, then
the chevron. The name is the model's, not the runtime's: the mark already says
which runtime it is, and repeating "Claude Code ·" would spend the row's width
on a fact the mark states. A runtime with no model choice shows its own name. A
remembered model the catalogue no longer lists shows its raw id rather than
vanishing. The value truncates inside a 220px measure.

Its accessible name is the host's label followed by the whole runtime: the
runtime, the model and the axes in force ("Agent: Claude Code · Opus 5.5 ·
High"). Its tooltip says the same.

### Rail button

A 28px square on `radius.control`, holding the runtime's mark at
`icon.size.sm`. At rest it is `text.muted` on no ground. Under the pointer it
takes `bg.hover` and `text.default`. The selected one takes `bg.selected` and
`text.primary`, and keeps it under the pointer. Its tooltip names the runtime.
The recent entry is the clock, at the very top. It is there only when the host
passes recent setups that this machine can still run, and then the surface opens
on it. The starred entry is the filled star, and it is there only while the
person has starred a model that this machine still offers.

The runtimes keep the order that the host gives them. New chat gives them with
the ones used last first, and that order does not change while the surface is
open.

### Search row

The search glyph and a bare field in `font.size.meta`, its placeholder in
`text.subtle`, inset `space.sm` by `space.lg`. The field is the tab stop and the
combobox, and the row is the box a person sees, so the row draws the focus
ring while the field has focus. It matters here more than in an ordinary field,
because the field takes focus the moment the surface opens.

### Model row

One model, not one catalogue id: a model's context-window variants fold into
one row, and the window is chosen on the foot. The row's runtime's own default
leads its models, with the runtime's name as its name.

- **Mark** — the runtime's, `icon.size.sm`, `text.muted`.
- **Name** — `font.size.body`, one line, truncating. A model with no label shows
  its id in the mono face at `font.size.meta`.
- **"New"** — the [micro chip](../micro-chip/component.md) for a model this
  machine first listed in the last few days. The row stays where the catalogue
  put it, so a pick made from memory still lands.
- **Id line** — mono `font.size.micro` at `font.tracking.wide`, `text.subtle`.
  It carries the provider while the list spans more than one (a search, the
  starred entry). It carries the model's id only when two rows of the list on
  screen would otherwise have the same name, so that a person can tell them
  apart. Most rows have no second line.
- **Note** — `font.size.micro`, `text.muted`. "Not listed" marks a remembered
  model the catalogue dropped; it still launches with that id.
- **Key hint** — the quick-select chord, `⌘1` to `⌘9` (`Ctrl+1` off macOS), on
  the first nine rows of what is shown. Mono `font.size.micro` in `text.subtle`
  on `bg.active`, `radius.chip`. A label, never a target. It is seen only while
  ⌘ (`Ctrl` off macOS) is held, and it keeps its place while it is hidden, so
  the row does not change width. It clears when the window loses focus.
- **Star** — a 20px button on `radius.chip` with the star at `icon.size.xs`.

The row is inset `space.xs` with `space.sm` before the mark, on
`radius.control`, with `space.sm` between its parts.

### Recent row

A whole setup that a chat was started with: the runtime, the model and every
setting. There are at most five, newest first. It is a model row with two
differences.

- **Setup line** — the settings in words, under the name, in `font.size.meta`
  and `text.muted`: "High · Ask first". It names the context window only when it
  is not the model's usual one, then the effort, then "Fast" when it is on, then
  the access. The access is always there. The line says exactly what the row
  applies.
- **No star** — a star keeps a model, and this row is more than a model.

A setup whose runtime, model or access this machine does not offer is not
shown. The selected row is the one that equals the setup in force.

### Foot

One trailing row for the settings of the model above: the context-window
selector, then the effort selector, then a host's permission control, at the
end of the row and in that order. Each appears only when the runtime offers
that axis. The context window sits before the effort because it is a property
of the model, and the effort is the one changed more often. The row wraps
rather than truncates. It is separated from the list by space alone. Over the
recent rows the foot is still about the setup in force.

## Variants

None. Every host opens the same surface with the same axes in the same place:
the composer's engine chip, a settings row, a scheduled agent's form, an extension's
panel. A host may pass a group note, a permission control and recent setups; it
may not rearrange the parts. Only New chat passes recent setups, because it is
where a chat is started.

## States

| Part        | State                              | Treatment                                                                                                 |
| ----------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Trigger     | rest, hover, open, focus, disabled | Those of the [trigger button](../trigger-button/component.md): the ground does not change on hover        |
| Rail button | rest                               | `text.muted`, no ground                                                                                   |
| Rail button | hover                              | `bg.hover`, `text.default`                                                                                |
| Rail button | selected                           | `bg.selected`, `text.primary`, held under the pointer                                                     |
| Rail button | while searching                    | none selected: a search spans every runtime                                                               |
| Model row   | hover                              | `bg.hover`, `text.primary`                                                                                |
| Model row   | highlighted                        | the same as hover: `data-active="true"`, the field's `aria-activedescendant`                              |
| Model row   | selected                           | `bg.selected`, `text.primary`, held under the pointer and the highlight                                   |
| Key hint    | rest                               | hidden, its place kept (`visibility: hidden`)                                                             |
| Key hint    | ⌘ or `Ctrl` held                   | shown                                                                                                     |
| Star        | rest                               | hidden (`opacity: 0`)                                                                                     |
| Star        | revealed                           | on the row's hover, on the highlight, on its own focus: `text.disabled`, `text.default` under the pointer |
| Star        | starred                            | always shown, `text.muted`, the star filled                                                               |
| List        | empty                              | one line in `text.subtle`: no model matches the search, or none is offered here                           |

The highlight reveals the star because ArrowRight from the field is the star's
only keyboard path, and an affordance that appears only under a pointer cannot
advertise it.

## Usage

- **The list is what the machine can run.** A host hands the picker the
  runtimes the machine that will run the agent has, and a runtime it lacks is
  left out unless it is the one already chosen, which the picker must still be
  able to name.
- **Selecting a row picks the runtime and the model together**, in one action,
  and closes the surface. Choosing a runtime's own row picks its default model.
  Choosing the selected family again keeps the context window picked on it.
- **Selecting a recent row applies the whole setup**: the runtime, the model,
  the context window, the effort, Fast and the access together, and closes the
  surface.
- **Stars are the person's own.** They are stored by the app, across every host
  of the picker, and a host never reads them. A star on a model this machine
  does not offer is kept and not shown.
- **Search reaches across every runtime.** A query suspends the rail's filter
  rather than intersecting with it, because a name you can spell is faster than
  a rail you have to pick first.
- **Do not put the axes beside the trigger.** A lone "Standard" next to "Opus
  5.5" is a setting nobody can name.

## Accessibility

- The trigger owns `aria-haspopup="dialog"`, `aria-expanded` and
  `aria-controls`; its name is the whole runtime, as above.
- The search field is the combobox and keeps focus for the life of the surface.
  ArrowUp and ArrowDown move the highlight and wrap; Enter picks the highlighted
  row; Home and End jump the list while the field is empty and belong to the
  caret otherwise. The highlighted row is named by `aria-activedescendant` and
  never focused. The list used to move real focus onto a row, and the first
  arrow then took focus off the field, so a person could narrow or walk the
  list but not both.
- `aria-selected` marks the runtime in force, which is a different fact from the
  highlight and outlives it.
- ArrowRight, with the caret at the end of the field, moves focus to the
  highlighted row's star; ArrowLeft on the star brings it back. Escape is not
  bound on the star: it closes the surface from anywhere inside it.
- `⌘1` to `⌘9` (`Ctrl` off macOS) pick the first nine rows of what is shown,
  from anywhere in the surface.
- The rail is one tab stop, the selected entry (the first while searching), and
  ArrowUp and ArrowDown move inside it. It is a radiogroup, not a tablist,
  because it filters a list and has no tab panels.
- The star's name says what it does and to which model ("Star Opus 5.5",
  "Unstar Opus 5.5"), with `aria-pressed`.
- Escape closes the surface and focus returns to the trigger.

## Shipped implementation

`src/renderer/src/components/ui/CliModelPicker.tsx`: `CliModelPickerButton`
(the trigger and its popover) and `CliModelPopoverSurface` (the surface alone,
for a host that opens it from a control of its own, such as the composer's
engine chip). The effort and context-window selectors are `ReasoningSelector`
(`ui/ReasoningSelector.tsx`), and the catalogue reading is
`ui/cliRuntimeCatalog.ts`. The design system's conformance test
(`ui/designSystemConformance.test.tsx`) mounts both and holds them to this
entry.
