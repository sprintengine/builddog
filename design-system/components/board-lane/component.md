# Board lane

The column chrome of a board: a header band naming the stage, a scrollable
list of task cards, and the drag-and-drop states a card moves through.
Extracted from the shipped `BoardLane` primitive
(`src/renderer/src/components/ui/BoardLane.tsx`).

The lane owns the column — its header rhythm, its scroll region, and its
drop states. It does **not** own the cards: children are `task-card`
components (already documented), and the card contract is unchanged inside a
lane. Use `list-row` when the items form a pick-one list; a lane is a stage
that work moves through.

## Anatomy

| Part           | Class                   | Required                                                                                   |
| -------------- | ----------------------- | ------------------------------------------------------------------------------------------ |
| Lane           | `.ds-board-lane`        | yes — a `<section>` with an `aria-label`                                                   |
| Header         | `.ds-board-lane-header` | yes — one band: label left, count right                                                    |
| Glyph          | `.ds-board-lane-glyph`  | no — a lifecycle glyph beside the label, `aria-hidden`                                     |
| Label          | `.ds-board-lane-label`  | yes — `font.size.meta` at `font.weight.emphasis`, `text.primary`, sentence case, truncates |
| Count          | `.ds-board-lane-count`  | yes — tabular, `font.size.micro`, `text.subtle`                                            |
| Body           | `.ds-board-lane-body`   | yes — an `<ol>` of cards, the lane's scroll region                                         |
| Empty line     | `.ds-board-lane-empty`  | when the lane has no cards — an `<li>` that says what empty means                          |
| Foot           | `.ds-board-lane-foot`   | no — a band under the body, outside its scroll, for a quick-add field                      |
| Drop indicator | `.ds-board-lane-drop`   | during a drag — a 2px accent hairline `<li>`                                               |

Lanes flex to fill the board row and shrink to a floor —
`--ds-board-lane-min-width`, 260px by default (a comfortable card width).
Past the floor the **board row** scrolls horizontally; **inside** the lane
only the body scrolls vertically. The header never scrolls away, and nor
does the foot: a quick-add field at the bottom of a long lane stays in reach.

## Variants

- **Default** — transparent: the lane is a region of the board canvas, and
  hairlines between cards carry the structure.
- **`--surface`** — the lane is a filled, hairline-bordered panel
  (`bg.surface`, `radius.overlay`, `border.subtle`), and the cards inside
  lift one step to `bg.surface-raised` with an inset hairline. The inset
  hairline is load-bearing in light mode, where `bg.surface` and
  `bg.surface-raised` are deliberately the same white and the tone step does
  nothing. Opt in when columns must read as discrete panels; default off so
  a board canvas is not a grid of cards inside cards.

## States

Four drag states, and the lane is always in exactly one:

| State           | Treatment                                                                    |
| --------------- | ---------------------------------------------------------------------------- |
| Default         | No special chrome                                                            |
| `--dimmed`      | `opacity: 0.4` — not a legal target for the dragged card                     |
| `--drop-target` | 1px accent ring with the lane's own corners — this lane will accept the card |
| `--source`      | Neutral, same as default — the lane the card left                            |

The accent ring and the 2px drop indicator are the accent as ink marking a
genuinely live process — the one thing besides focus the accent budget lets
a hairline say. At rest a board shows no accent at all.

## Usage

**The header is one band.** Label and glyph on the left, count on the right,
nothing else. Lane-level actions belong in the board's own chrome or a
context menu — a button row per lane multiplies controls by column count.

**The foot holds one thing.** A field for adding a card to this lane, filling
the lane's width. It is not a second header and not a toolbar: the same rule
that keeps buttons out of the header keeps them out of the foot. The field's
own accessible name says which lane it adds to ("Add a task to Triage").

**The count is the lane's canonical count.** Never restate it in the lane
(an empty-state line that says "0 items" under a header that says 0).

**Drop position is the card midpoint.** During a drag, the drop index is
found by comparing the pointer's y position with each card's vertical
midpoint; the consumer interleaves one drop indicator at that index. One
indicator on the whole board — it marks the place, not the possibilities.

**Reordering is the just-changed motion.** When cards move, they slide to
their new slots (a FLIP pass in the shipped primitive) composing
`motion.duration.normal` and `motion.ease.standard` — a pattern-owned
entrance, not a fourth motion. Reduced motion swaps the slide for an
immediate move; the reorder itself is never withheld.

**Drag is never the only path.** A pointer drag has no keyboard equivalent,
so every card move must also be reachable another way. The shipped board
moves the focused card with Alt and an arrow key: up and down reorder it in
its lane, left and right carry it to the next lane that accepts it. The card
keeps focus as it moves, the move is said aloud through a polite live region,
and each press is sent as one move at once. A held key moves the card once,
not again for each repeat. A
context-menu "Move to…" or the detail pane is a further path, not a
replacement. A board you cannot operate from the keyboard is a bug, not a
style.

**A lane may refuse drops.** A lane that work cannot be put into by hand (a
Done lane that only a merged pull request fills) is `--dimmed` for the whole
drag, never shows the drop indicator, and is skipped by the keyboard move.

**Empty is a state, not an absence.** An empty lane keeps its header and its
body height, and says what the emptiness means ("Nothing in review") —
otherwise an empty column and a failed load render identically.

## Accessibility

- Each lane is a `<section>` with an `aria-label` naming the stage
  ("In review lane"); the body is an `<ol>`, so assistive technology reports
  position in set for free.
- The lane's title (its glyph and label) is an `<h3>` on every board, so a
  screen reader's heading navigation moves from lane to lane. A board sits
  under its page's or panel's own title, so the lanes are the third level.
- The lane label's glyph is `aria-hidden` — the label carries the meaning.
- The drop indicator is `aria-hidden`; the _result_ of a drop is announced
  by the move's non-drag path, not by decoration.
- The dimmed state keeps its content readable — 0.4 opacity signals
  ineligibility during a drag that a pointer user is already mid-gesture on;
  it never carries information a keyboard user cannot get elsewhere.
- If the lane's body scrolls and must be keyboard-scrollable on its own,
  give it `tabindex="0"` and the inward focus ring, as `tabs` does for its
  panel. When every card inside is focusable, the cards themselves usually
  carry the scroll and the extra tab stop is noise — decide per surface.

## Shipped implementation

`src/renderer/src/components/ui/BoardLane.tsx`, exporting `BoardLane` (with
its `foot` slot and `emptyText`), `BoardLaneDropIndicator` (the between-cards
insertion mark) and `computeBoardLaneDropIndex` (the pure drop-target maths,
kept separate so the drop position is testable without a drag).
