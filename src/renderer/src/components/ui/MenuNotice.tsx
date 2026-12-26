import React, { type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { LifecycleGlyph } from './LifecycleGlyph'
import { LinkButton } from './LinkButton'

// A failure inside a menu or a picker, where an `InlineNotice` box would be a
// card in a card: the same glyph and ink as the notice, one line, and the way to
// try again beside the words. The raw reason goes in `detail`, on hover.

export type MenuNoticeProps = {
  /** What failed, in one plain sentence. */
  children: React.ReactNode
  tone?: 'error' | 'warn'
  /** Reads it again. Leave it out only where nothing the person does here helps. */
  onRetry?: () => void
  /** The technical reason, shown on hover. */
  detail?: string
  className?: string
}

export function MenuNotice({ children, tone = 'error', onRetry, detail, className }: MenuNoticeProps): JSX.Element {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      title={detail}
      className={`flex items-start gap-2 [:where(&)]:px-2.5 [:where(&)]:py-1.5 text-meta leading-4 text-[color:var(--text-default)] ${className ?? ''}`}
    >
      <LifecycleGlyph state={tone === 'error' ? 'failed' : 'needs_input'} live={false} />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</span>
      {onRetry ? (
        // The press is kept off the field: a picker's search box holds the focus.
        <LinkButton
          className="shrink-0"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onRetry}
          data-menu-notice-retry=""
        >
          {copy.ui.retryButton.tryAgain}
        </LinkButton>
      ) : null}
    </div>
  )
}
