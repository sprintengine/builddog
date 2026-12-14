import React, { type JSX } from 'react'

// The frame and the two lines that the cards an agent's offers draw share:
// the plugin card and the command-line tool card.

export function OfferFrame({
  children,
  frameRef,
}: {
  children: React.ReactNode
  /** The card's own box, for something drawn under it (the tool card's terminal). */
  frameRef?: (element: HTMLDivElement | null) => void
}): JSX.Element {
  return (
    <div
      ref={frameRef}
      data-copy-exclude=""
      className={
        // One width whatever it says, so the card does not jump as it changes state.
        'mb-3 flex w-full max-w-lg items-center gap-3 rounded-lg border ' +
        'border-[color:var(--border-default)] bg-[color:var(--bg-surface-raised)] py-2.5 pl-2.5 pr-3'
      }
    >
      {children}
    </div>
  )
}

export function OfferText({ name, line }: { name: string; line: string }): JSX.Element {
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate text-body font-semibold text-[color:var(--text-strong)]">{name}</div>
      <div className="truncate text-meta text-[color:var(--text-muted)]" title={line}>
        {line}
      </div>
    </div>
  )
}
