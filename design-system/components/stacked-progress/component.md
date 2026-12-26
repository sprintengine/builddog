# Stacked progress

How a body of work splits across its stages, as one bar: what is done, what
waits in review, what is in progress, and what remains, in that order. It
answers "how far along is this" for a board or a run of agents, where one
number would hide that half the work is waiting on a person.

It is a display, not a control. Use the [meter](../meter/component.md) for one
share of a budget that refills, and a progress bar for one thing that is
loading. Reach for this when the work has stages and the stages matter.

## Anatomy

| Part    | Class                                             | Required                                                            |
| ------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| Bar     | `.ds-stacked-progress`                            | yes — a 4px row of segments with a `space.3xs` gap                  |
| Segment | `.ds-stacked-progress-segment` + a stage modifier | one per stage with a count above zero, or one per item in `--cells` |

A segment's share is its count, set as `--ds-stacked-progress-count` on the
segment. A stage with nothing in it draws no segment, so a bar of finished
work is one green rule rather than a green rule beside three empty slivers.

The bar never carries its own numbers. The consumer says the counts in words
beside it ("3 of 12 done, 2 in review"), and the bar's accessible value says
them too.

## Variants

- **Stages** (default) — one segment per stage, each as wide as its count.
  Each stage has a status tone of its own: `--done` in `status.good`,
  `--review` in `status.warn`, `--progress` in `status.info`, `--remaining`
  the bare track in `border.default`.
- **`--cells`** — one segment per item, every cell the same width, for a
  handful of things a person counts: the agents of a workflow. The order
  still runs done, in review, in progress, remaining.
- **`--ink`** — one identity ink, set as `--ds-stacked-progress-ink`, at
  falling strength: done in the full ink, in review at 70%, in progress at
  45%, remaining the track. For a surface whose identity has a colour of its
  own, such as the workflow board's sand. It never takes a status tone as its
  ink.

## States

| State          | Treatment                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Rest           | Still                                                                                                                                      |
| `--live`       | The in-progress share breathes (`motion.duration.progress-pulse`) while the work runs: the one motion the bar has, meaning alive right now |
| Reduced motion | `--live` is still                                                                                                                          |
| Empty          | No items: the consumer draws nothing rather than an empty track                                                                            |

## Usage

- **The order is fixed.** Done on the left, remaining on the right, so two
  bars compare at a glance. A board's own lane order does not reorder it.
- **Four stages at most.** A board with more lanes folds them into these four
  (a blocked lane counts as remaining, a lane of work waiting on a person as
  in review). A bar of seven colours is a legend nobody reads.
- **Never the accent.** The accent is the same green as done, so in a 4px bar
  work in progress would read as finished.

## Accessibility

- The bar is `role="progressbar"` with `aria-valuemin` 0, `aria-valuemax` the
  total, `aria-valuenow` the done count, and an `aria-valuetext` that says
  every stage in words ("3 done, 2 in review, 4 in progress, 3 remaining").
  It takes its name from the consumer (`aria-label` or `aria-labelledby`).
- Where the same counts already stand beside it in words, the bar is
  decorative (`aria-hidden`) so that they are not read twice.
- Colour is never the only carrier: the counts are in the value text and in
  the consumer's words, and the order of the segments is fixed.
