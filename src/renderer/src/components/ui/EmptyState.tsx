import React, { type JSX } from 'react'

// The kit's empty state. Five surfaces declared a local `EmptyState`
// (or `DetailEmptyState`) for the same idea, and they disagreed on nearly
// everything: `text-sm` vs `text-body` vs `text-micro` for the line, centred in
// the pane vs padded at the top of a list, an action button that was a
// hand-rolled `rounded bg-…` rather than the kit's, and one that hardcoded
// `--text-disabled` for a sentence a person is meant to read.
//
// Three densities, because there are three genuinely different jobs:
//
//   pane  fills the space where content would be — a workspace with nothing
//         open, a detail pane with nothing selected. Centred, with room.
//   list  sits inside a list that came back empty. Top-aligned and compact, so
//         it reads as "this list is empty" rather than as a page of its own.
//   menu  one line where a menu's rows would be.
//
// Nothing here is for a wait: that is `LoadingLine` or `LoadingOverlay`.
//
// The glyph slot is `icon-lg` (22px), which is what that token's own comment in
// assets/index.css says it is for ("prominent affordances and empty-state
// glyphs") — the one place in the ramp with a documented use for this.

export type EmptyStateProps = {
  /** The one sentence. Plain language, and never in disabled ink — this is copy
   *  to be read, not a greyed-out control. */
  title: React.ReactNode
  /** Optional second line: why it is empty, or what would fill it. */
  body?: React.ReactNode
  /** An optional glyph above the title. */
  glyph?: React.ReactNode
  /** The one call to action, when there is something to do about it. */
  action?: React.ReactNode
  /** `pane` (default) fills a region; `list` sits inside an empty list; `menu`
   *  is one quiet line in a menu or a picker, and draws the title alone. */
  density?: 'pane' | 'list' | 'menu'
  className?: string
}

export function EmptyState({ title, body, glyph, action, density = 'pane', className }: EmptyStateProps): JSX.Element {
  if (density === 'menu') {
    return (
      <p
        role="status"
        className={`[:where(&)]:px-2.5 [:where(&)]:py-1.5 text-meta text-[color:var(--text-muted)] [overflow-wrap:anywhere] ${className ?? ''}`}
      >
        {title}
      </p>
    )
  }
  const pane = density === 'pane'
  // One line alone in a list ("This folder is empty") is a remark. As soon as
  // something hangs under it, it is a heading and takes a heading's weight.
  const heading = pane || Boolean(body) || Boolean(action)
  return (
    <div
      className={[
        'flex flex-col items-center text-center',
        // `space.4xl` (32px) is the scale's top step; the 40px this carried was
        // on no step.
        pane ? 'h-full justify-center gap-1 px-6 py-8' : 'gap-1 px-3 py-8',
        className ?? '',
      ].join(' ')}
    >
      {glyph ? (
        // The tile gives an empty page somewhere to look first. `min-*`, not
        // `size-*`: a drawing that is deliberately larger than a glyph grows
        // the tile rather than running out of it.
        <span className="mb-2 flex min-h-9 min-w-9 items-center justify-center rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)] text-[color:var(--text-muted)]">
          {glyph}
        </span>
      ) : null}
      <p
        className={[
          'max-w-[46ch] text-body [overflow-wrap:anywhere]',
          heading ? 'font-medium text-[color:var(--text-strong)]' : 'text-[color:var(--text-muted)]',
        ].join(' ')}
      >
        {title}
      </p>
      {body ? (
        <div className="max-w-[46ch] text-meta leading-5 text-[color:var(--text-muted)] [overflow-wrap:anywhere]">
          {body}
        </div>
      ) : null}
      {action ? <div className="mt-3 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  )
}
