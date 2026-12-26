# Empty state

**Status: shipped 2026-08-05** — `src/renderer/src/components/ui/`.

What a surface shows when it has nothing to show: a glyph, a title, an
optional body line, and at most one call-to-action — never a dead end on a
first-run surface. Five local `EmptyState` components re-declare this idea
today (`workspace/WorkspaceManager.tsx`, `AutomationsPanel.tsx`,
`AutomationsList.tsx`, `SkillsDiscover.tsx`), and
the `icon.size.lg` token already names "empty-state glyphs" as a use with no
component to consume it.

## As shipped

Three densities:

| Density          | Where                                                             | Shape                           |
| ---------------- | ----------------------------------------------------------------- | ------------------------------- |
| `pane` (default) | a region with nothing in it — no workspace open, nothing selected | fills the height, centred       |
| `list`           | a list that came back empty                                       | top-aligned and compact         |
| `menu`           | a menu or a picker with no rows to show                           | one quiet line, the title alone |

The title is `text.primary` at `font.weight.emphasis`, so that an empty page has
somewhere to look first; then the body in `text.muted` and at most one action. A
list's title that stands alone ("This folder is empty") is a remark, not a
heading, and stays `text.muted` at normal weight. The optional glyph stands on a
36px tile with a `border.subtle` hairline.

A wait is never an empty state: that is a loading line or overlay (see
`spinner`), or skeleton rows.

**Ruling — copy is readable ink, never `text.disabled`.** One hand-roll rendered
its sentence in `text.disabled`: copy meant to be read, greyed out as though it
were a dead control, next to the only thing on screen you could actually do.

**Ruling — no accent disc.** A glyph in an `accent.soft` disc was proposed as the
base. A list that filtered down to nothing does not earn a prominent accent
treatment, and giving every empty list one would spend the accent budget on
absence.

## Consumers (2026-08-05)

The three dialects the audit found are one row now. Module absence (workspace
and door), the aux windows' bare centred mono text, the review canvas's
hand-rolled resting states and the memory graph's "nothing indexed yet" canvas all render this component; the settings
and connectors lists that used to say "nothing here" inside a left-barred div
render it at `list` density.

**Ruling — the glyph slot is a size, not a ceiling.** It is `icon.size.lg`, and
a glyph on the ramp lands exactly on it; an illustration that is deliberately
larger (the component gallery's card skeleton) sets its own box rather than
overflowing a fixed one into the title.

`designSystemAxes.test.ts` fails on the next component that names itself for
this job without consuming the primitive — with two ruled exceptions on the
record there: a first-run chat CANVAS (the richer class this entry declined to
absorb) and a card's dashed preview placeholder, which is not a surface with
nothing to show.
