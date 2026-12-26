# Principles

One page on how BuildDog looks. The tokens hold the values, and this says how
to use them. When it is silent, use your judgement.

## The look

Calm, soft and precise. Panels are a quiet off-white or near-black. The things
a person can press or type in stand slightly off the panel, on a lighter fill, a
thin border and a small shadow. Everything else is flat, which is what makes
the raised things easy to find.

Controls that sit together share a height and a corner. There are two heights
for labelled controls: 26px in toolbars and 32px everywhere else.

## Restraint

The accent colour fills the main action. Selection is neutral. Take elements
away before you shrink them.

## Identity colour

A colour may name something: a vendor's mark, a file type, a machine. It never
says how that thing is doing.

## Selection and focus

A selected row takes a soft neutral fill. Keyboard focus is a 2px ring with a
2px gap, and it is never removed.

## Hairlines carry the structure

Panels, rows and tables are divided by 1px lines and by space. Rows inside a
card are divided by dashed lines. Shadows belong to raised controls, cards and
things that float. Inside a dialog or a popover, use space instead of lines.

## Space and size

Use the spacing scale. Corners nest: 8px controls sit inside 12px cards and
menus. Nothing pressable is smaller than 24px, even when it is drawn smaller.

## Type

Inter for the interface and JetBrains Mono for code. Math and canvas drawings
use their own faces. The wordmark alone is set in Young Serif. Primary content
is at least 13px.

## Copy

Plain sentences in sentence case. Leave out text that repeats what the screen
already shows. The app does not name itself in ordinary copy. An empty field is
not an error.

## Composition

A list surface puts its "New" action first, then its search, then its rows. The
app rail holds places, not actions, and a badge on it means that something
waits for the person.

## Status and warnings

Say a state with a word or a glyph, never with colour alone or a dot. Warnings
have three places: a toast, a chat's own warning row, or the log.

## Chart colour

Series take the chart colours in order. They never mean good or bad.

## Motion

Short, and only to show what changed. Nothing moves for a person who asked for
reduced motion.

- What floats arrives and leaves: a dialog, menu, popover, card, toast and the
  command palette fade out over `motion.duration.fast`. The surface itself goes
  at once, and a still copy of it fades, so leaving never holds back a press, a
  key or the return of focus (`useExitMotion`, `ui/motion.ts`).
- A tooltip opens at once and closes at once.
- A list of up to about sixty rows slides its rows to their new places when one
  comes or goes (`useListMotion`, the same file).
- What opens in place takes its height over `motion.duration.normal`
  ([disclosure](../components/disclosure/component.md)), never in a transcript
  that is still being written.

## Accessibility

- Text meets WCAG 2.1 AA on the surface that it sits on, in every theme.
- Everything works from the keyboard, in a sensible order.
- Every control has a name, and an icon-only button has an `aria-label`.
- Escape closes the top layer only, and focus goes back to what opened it.
- Loading, empty, failed and unavailable never look the same.

## Modes

Light and dark come from the same semantic tokens. Do not write a style for one
mode.

## Window material

Glass and tint belong to the window's frame. Text on them still meets AA.
