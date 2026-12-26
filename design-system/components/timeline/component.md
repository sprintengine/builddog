# Timeline

What was done, in order: one line of work from the top to the bottom, with the
side lines that left it and came back. It answers "how did this get here" for a
build, the history of a review or a deployment, where a plain list would hide
that two things ran at once or that one of them was given up.

Use a list for things with no order, a table for records that are compared by
column, and Steps in the components catalogue for a short plan whose stages are
known before the work starts.

## Anatomy

| Part       | Class                                           | Required                                                                                                |
| ---------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Timeline   | `.ds-timeline`                                  | yes. It is one tab stop                                                                                 |
| Row        | `.ds-timeline-row`, with `--ds-timeline-indent` | one for each item                                                                                       |
| Line       | `.ds-timeline-rail`, `.ds-timeline-bend`        | the lines that pass a row, or that leave another for it                                                 |
| Item       | `.ds-timeline-item` and a kind                  | yes                                                                                                     |
| Title      | `.ds-timeline-title`                            | yes, at most two lines                                                                                  |
| Quiet line | `.ds-timeline-quiet`                            | what was done, the diff count, and the time that it took. An item with only a glyph and a time has none |

## Kinds

- **Step** (the default) is a card, on the raised surface with a hairline.
- **Note** (`--note`) is something from outside that joined the work, such as a
  request. It is flat and filled, and needs no quiet line.
- **Branch** (`--branch`) is the head of a side line: its name in
  `timeline.branch`, with a chevron that folds the line's items, and no card.
  Its time stands at the right of its title, and what is under the title starts
  where the title does, clear of the line that runs down from the chevron.

## Layouts

- **List** is one column on a rail. A branch's items stand together under its
  header, one indent in. After four indents the rows go no further in, so that
  the titles keep their room.
- **Graph** puts each branch in a column beside the line that it left. Its line
  leaves where the branch starts, and returns where the other line goes on
  after it. Items that ran at the same time stand side by side.
- By itself, a timeline draws the graph when something branches and every
  column has 200px, and the list otherwise. The phone always draws the list.

## States

| State       | Treatment                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| Not started | The empty ring of the lifecycle glyphs, and a muted title                                                 |
| Running     | The [working mark](../liveness/component.md), and a time that counts up                                   |
| Done        | The item's own glyph. Nothing marks it, since most items are done                                         |
| Failed      | The failed glyph and the word "Failed" in `status.danger`                                                 |
| Abandoned   | A dashed edge, a struck-through title and a dashed line. It stands beside its line, which goes on past it |
| Hover       | The hover ground and the strong hairline                                                                  |
| Selected    | `bg.selected` with the strong hairline                                                                    |
| Focus       | The ring, inside the item that the keyboard is on                                                         |

## Usage

- **The title is what was done, in a person's words.** The quiet line says how:
  "Ran 3 commands", "Edited 2 files". A title that needs a third line is two
  steps.
- **A glyph and a time do not make a line.** With no words and no diff count to
  go under the title, the glyph stands before it and the time at its right.
- **One mark for each item.** How an item stands takes the place of its glyph.
- **Pressing an item is its action.** An item has no button of its own for
  opening it.
- **The counts give way before the words do.** In a narrow card the diff count
  and the time take a line of their own.
- **The branch ink names a side line** and says nothing about how it is doing.
- **New items arrive at the end.** Someone who is at the end stays at the end,
  and someone who has scrolled up is not moved. A timeline of work that is still
  going on can open at its end (`follow`); any other opens at its first item.
- **Clearing the selection moves nothing.** Selecting an item brings it into
  view.

## Accessibility

- It is a `tree` with a name, and each item is a `treeitem` with its
  `aria-level`. A branch has `aria-expanded`. In the graph the order is the
  list's, so that a branch is heard together.
- One tab stop. Up, Down, Home and End move; Right opens a branch or goes into
  it, and Left closes it or goes to its header; Enter and Space select.
- Every state is said in words, on the item or to a screen reader alone. The
  lines are decoration (`aria-hidden`), and colour is never the only carrier.
- With reduced motion the working mark rests, and nothing else moves.
