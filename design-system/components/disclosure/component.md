# Disclosure

What opens and folds in place: more settings under a row, the detail of a log
line, the raw words of an error. `src/renderer/src/components/ui/Disclosure.tsx`.

## Anatomy

| Part    | Class                    | Required                                                 |
| ------- | ------------------------ | -------------------------------------------------------- |
| Control | the caller's button      | yes — `aria-expanded`, and `aria-controls` while open    |
| Chevron | `.ds-disclosure-chevron` | yes — `Chevron`, `icon.size.xs`; one mark that turns     |
| Panel   | `.ds-disclosure`         | yes — `Disclosure`; grows to the height of what it holds |

## Variants

- **`Disclosure`** — the panel alone, for a control that the caller draws. It
  mounts its content when it opens and takes it away once it has closed, so a
  form that reads on mount does not read while folded.
- **`Chevron`** — `rest="right"` turns down when open: a tree, a group, a fold.
  `rest="down"` turns up: a row that opens under itself.
- **`Details`** — a whole fold on the browser's own `<details>`, for "Show
  details".

## States

| State            | Treatment                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| Opening, closing | The height moves over `motion.duration.normal`, and is clipped only while it moves. The chevron turns with it |
| Reduced motion   | Open and closed in one frame                                                                                  |

## Usage

- Not in a transcript that is still being written: a height that moves while
  words arrive makes the page swim.
- Never two chevrons on one row, and never a different glyph for the same act.

## Accessibility

- The control is a real button and carries the state. The chevron is
  `aria-hidden`.
- Focus stays on the control when it opens or folds.
