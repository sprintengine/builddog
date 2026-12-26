# Spinner

The "working on this, and it will finish" mark: a faint track ring with a
90° accent arc rotating through it, at icon scale, beside the thing that is
working. It is for a bounded wait (a button's action, a task row's run). An
agent or process that runs for as long as it runs wears the working mark
(`liveness`) instead.
Extracted from the source product's `Spinner`
(`src/renderer/src/components/ui/Spinner.tsx`); the same drawing serves the
lifecycle glyph's in-progress state, so a spinning task row and a spinning
button say "live" with the same shape.

This entry also owns the two ways to say **"we are fetching this"**: the
**loading line** (`ui/LoadingLine.tsx`), for a list, a menu or a section, and the
**loading overlay** (`ui/LoadingOverlay.tsx`), which is the same line centred in a
pane or a window. One line everywhere: a 16px spinner, one sentence at
`font.size.meta` in `text.muted`, `role="status"`. It stays unseen for the first
160ms, so a read that answers at once never flashes a spinner. Do not write one
by hand.

Choosing among the three loading idioms:

- **Spinner** — a _specific, named_ process is live: this task, this sync,
  this button's submit.
- **Skeleton** — the panel's incoming _shape_ is known; ghost it (see
  `skeleton`).
- **Loading line or overlay** — there is no shape to promise yet: a spinner and
  one sentence.

The overlay drew the working mark until 2026-12-26. The same wait was then drawn
one way in a pane and another in a list or a menu, so both take the spinner now.
The working mark keeps one meaning: an agent or a process is at work.

## Anatomy

Spinner:

| Part | Class         | Required                                                                    |
| ---- | ------------- | --------------------------------------------------------------------------- |
| Mark | `.ds-spinner` | yes — an inline SVG: track circle at 22% stroke opacity, quarter arc on top |

Loading overlay:

| Part   | Class                       | Required                                             |
| ------ | --------------------------- | ---------------------------------------------------- |
| Region | `.ds-loading-overlay`       | yes — fills and centers within the panel             |
| Body   | `.ds-loading-overlay-body`  | yes — mark + label cluster, `space.sm` gap           |
| Mark   | `.ds-spinner`               | yes — `aria-hidden`                                  |
| Label  | `.ds-loading-overlay-label` | yes — one sentence, `font.size.meta` in `text.muted` |

## Variants

- Spinner default — `icon.size.sm`, `accent.primary` ink.
- `ds-spinner--md` — `icon.size.md`, for `size.control.md` contexts. Nothing
  larger: a spinner bigger than an icon is a panel state, and panel states are
  the overlay's job.
- The overlay has no variants. One mark, one sentence, centered.

## States

| State          | Treatment                                                               |
| -------------- | ----------------------------------------------------------------------- |
| Live           | The arc rotates, continuous                                             |
| Reduced motion | Freezes to its at-rest arc. The shape and the label still say "working" |
| Done           | The mark unmounts. No completion flourish                               |

A frozen spinner still reads: track + arc is the in-progress shape whether or
not it moves, which is what makes the reduced-motion state honest rather than
broken.

## Usage

- **A spinner means live, now.** Never ambient decoration, never "the app is
  generally busy", and removed the moment the process ends. If it might spin
  for less than ~300ms, debounce its appearance — a flash-spinner is noise.
- At most one motion treatment animating per view — the ceiling from
  `foundations/principles.md`. A list where every row could spin shows the
  arc on genuinely running rows only; three simultaneous spinners is a
  hierarchy failure, not a busy app.
- The spinner sits beside its subject at icon scale, sharing the row's gap —
  never floated over content, and centred in a panel only by the
  overlay, with its sentence.
- The overlay's sentence names the work ("Loading sessions…"), sentence case,
  no product name, no reassurance prose. One line; if there is more to say,
  the panel has content and should show it.
- Motion is never the sole signal: adjacent text (a "Running" label, the
  overlay's sentence) or an accessible name always carries the state in
  words.

## Accessibility

- A spinner beside text that already names the state is decorative:
  `aria-hidden="true"`, no role. A spinner standing alone carries
  `role="img"` and an `aria-label` naming the work — never an unlabeled
  moving mark.
- The overlay region is `role="status"` with `aria-live="polite"`: it
  announces once, and loading is never assertive. The spinner inside it
  is `aria-hidden` — the sentence is the announcement.
- Both honor `prefers-reduced-motion: reduce` in CSS, not in script, so the
  preference works even where no framework mounted.
- The rotation and pulse are opacity/transform-only animations — cheap to
  composite, no layout thrash while real work competes for the main thread.

## Known drift

The spinner's rotation period (900ms) is a shipped value with no token: it is a loop, not a transition, so the
three `motion.duration.*` steps do not apply.
