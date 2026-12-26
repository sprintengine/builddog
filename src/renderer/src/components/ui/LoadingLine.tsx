import React, { type JSX } from 'react'

import { Spinner } from './Spinner'

// "We are fetching this": one spinner, one short sentence, one size, for a
// list, a menu or a section. A whole pane or window uses `LoadingOverlay`, which
// centres this line; a list whose rows have a known shape uses `SkeletonRows`.
//
// It stays unseen for the first moment (`.loading-delay` in index.css), so a
// read that answers at once never flashes a spinner. The place is held from the
// start, and a screen reader is told from the start.

export type LoadingLineProps = {
  /** What is being fetched, in words that end in "…". */
  label: string
  /** The padding of what it stands in: a list or a section (default), a menu or a picker, or none. */
  place?: 'list' | 'menu' | 'bare'
  className?: string
}

const PLACE: Record<NonNullable<LoadingLineProps['place']>, string> = {
  // At no specificity, so that a host with an inset of its own names it.
  list: '[:where(&)]:px-1 [:where(&)]:py-3',
  menu: '[:where(&)]:px-2.5 [:where(&)]:py-1.5',
  bare: '',
}

export function LoadingLine({ label, place = 'list', className }: LoadingLineProps): JSX.Element {
  return (
    <div
      role="status"
      className={[
        'loading-delay flex min-w-0 items-center gap-2 text-meta text-[color:var(--text-muted)]',
        PLACE[place],
        className ?? '',
      ].join(' ')}
    >
      <Spinner />
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </div>
  )
}
