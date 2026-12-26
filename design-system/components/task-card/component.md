# Task card

Extracted from the source product's `TaskCard` primitive — the canonical
board-card and inbox-row surface. Its family contract keeps every worklist
in the product reading as one system.

## Anatomy

- The card itself is the single interactive element (a `<button>` or a row
  with one click target) on `bg.surface` with a `border.subtle` hairline and
  `radius.control`.
- Leading: an optional status mark (`.ds-status-dot` + a tone modifier, from
  `status-dot`) — the tone's 13px glyph, or the working mark while the task
  runs. Never a dot: the product draws no status dots (owner ruling
  2026-09-28). Status only — omit it when the surrounding column or text
  already states the status.
- Identifier: mono, tabular numerals, `font.size.meta`, `text.subtle`.
- Title: `font.size.body` at `font.weight.medium`, truncating to one line.
- Trailing: display-only meta (age, count) in `text.muted`; never
  interactive.

The card variant (`.ds-task-card--card`) stacks its content in a body
(`.ds-task-card-body`) instead of one line:

| Part            | Class                       | Required                                                                                                     |
| --------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Body            | `.ds-task-card-body`        | yes — the column that holds the parts below                                                                  |
| Title           | `.ds-task-card-title`       | yes — `font.size.body` at `font.weight.medium`, clamped to two lines                                         |
| Supporting line | `.ds-task-card-supporting`  | no — `font.size.micro` in `text.muted`, clamped to two lines                                                 |
| Footer          | `.ds-task-card-footer`      | no — one row in `font.size.micro` and `text.subtle` that never wraps                                         |
| Footer text     | `.ds-task-card-footer-text` | no — the footer's words; they take the room that is left and truncate                                        |
| Footer mark     | `.ds-task-card-footer-mark` | no — a display-only glyph at `icon.size.xs`: the agent that works the task, a pull request, a design preview |

Everything in the card aligns to the start, so neighbouring cards whose titles
take one and two lines still start their titles on the same line. In the
footer, marks keep their width and the footer text takes what is left; a mark
or a time placed after the text therefore sits at the end of the row.

## Variants

- Row: one line, identifier and title share the baseline. A footer, where
  there is one, sits at the end of that line and takes at most half of it.
- Card (`--card`): the title clamps to two lines, an optional supporting line
  clamps to two, and an optional footer row never wraps and truncates. An
  identifier, where the board has one, sits above the title. Same tokens,
  different stacking.
- Mark tones: the `status-dot` set — default neutral (ring with a bar),
  `--good` (check), `--warn` (ring with "!"), `--danger` (ring with "×"), and
  `--working` for a task running now.

## States

- Hover: `bg.hover` only — no shadow, scale, or glow.
- Selected (focused pane): `bg.selected` neutral fill, border lifts to
  `border.default`, title ink lifts to `text.primary`.
- Selected (resting pane): `bg.selected-resting`. A board that is not the
  focused pane shows its selection at this tier — see `patterns/selection`.
- Focus-visible: `focus.ring`.
- Draggable: a card that can be moved shows the grab cursor; while it is in
  flight it dims (`--dragging`, 0.6 opacity), and the lane shows where it
  will land (see `board-lane`).

Selection is neutral, never the accent, and carries no left bar. The accent is
reserved for the primary action.

## Usage

- The mark is a status signal, not decoration or category color; done/healthy
  rows usually carry no mark at all.
- Do not add a second interactive element inside the card; actions live in a
  context menu or the detail surface.
- Keep the trailing slot to short meta (relative age, a count).

**An icon inside a card carries its tooltip by pointer only, and its words
live in the card.** The tooltip spec asks for a focusable trigger, and this
spec forbids a second control in a card, so a footer mark is never a trigger
of its own and never a tab stop. It shows its tooltip when the pointer rests
on it, as an elaboration. The same words are part of the card's accessible
description (the card points `aria-describedby` at its supporting line and
footer, and each meaning-bearing mark carries `role="img"` with an
`aria-label`), so a keyboard, screen reader or touch user loses nothing by
never seeing the tooltip. The card stays the one focus stop and the one press
target. A value that everyone must see at a glance is written out in the
footer text rather than left to a tooltip.

## Accessibility

- The card exposes one accessible name combining identifier and title. The
  card variant describes itself with its supporting line and footer
  (`aria-describedby`), which is where a footer mark's words are read.
- A card that can be moved has a keyboard path as well as a drag (see
  `board-lane`); the card says how in its description.
- A card with a context menu names its key in `aria-keyshortcuts` (Shift+F10).
  It never claims `aria-haspopup`, which would say that pressing the card opens
  the menu.
- Selection is conveyed with `aria-pressed` (or `aria-selected` in list
  semantics), never by the fill alone — assistive technology reads the state
  from the attribute, and the ink lift to `text.primary` carries it visually.
- Status marks are `aria-hidden` when adjacent text already carries the state;
  otherwise give them a `role="img"` label.

## Drift ruling (2026-08-05)

**This spec won on both counts; the code moved.**

- **Title is `font.size.body` (13px)**, not `meta`. A card's title is its
  primary content; at `meta` it sat level with the supporting line beneath it.
  Ruled together with `inbox-row` and the door rails so every
  title-over-supporting pair in the system uses the same two steps.
- **Identifier is `font.size.meta` in `text.subtle`**, in both variants. It
  shipped at `micro`, and — only on the card variant — in `text.muted`, so the
  same identifier changed weight depending on which variant happened to be
  showing it. One identifier, one treatment.
