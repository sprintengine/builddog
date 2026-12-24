import React from 'react'
import { useInOverlaySurface } from './overlaySurface'
import { TruncatedText } from './TruncatedText'

type PanelHeaderProps = {
  title: string
  /** Scope as plain text. Use sentence case; omit when the title is self-evident. */
  subtitle?: string
  /** Optional canonical count rendered next to the title. */
  count?: number | string
  titleId?: string
  /** At most one. */
  primaryAction?: React.ReactNode
}

/**
 * In a pane one `border.subtle` hairline separates the header from the body,
 * which shares its ground. Inside an overlay (a dialog, popover or drawer, see
 * `OverlaySurfaceContext`) space alone does: the shell draws its own edge, and
 * a rule under the title cuts a small surface into strips.
 */
export function PanelHeader({ title, subtitle, count, titleId, primaryAction }: PanelHeaderProps) {
  const inOverlay = useInOverlaySurface()
  return (
    <header
      className={`relative flex items-center justify-between gap-3 px-3 py-2 ${
        // No ground of its own in an overlay: the shell's is the one surface,
        // and a header painting `bg.surface` over a raised popover is a band
        // a shade off the card it sits in.
        inOverlay ? '' : 'border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <TruncatedText
          as="h2"
          id={titleId}
          text={title}
          className="text-body font-semibold text-[color:var(--text-strong)]"
        />
        {count !== undefined ? (
          <span className="tabular-nums text-meta text-[color:var(--text-muted)]">{count}</span>
        ) : null}
        {subtitle ? (
          // Shrinks far ahead of the title: a narrow panel that clips its own
          // name to "Bac…" while the scope word beside it stays whole has the
          // priority backwards. The scope gives up its space first, and the
          // title only starts truncating once the subtitle is gone. The title
          // attribute is the truncation's overflow reveal — a subtitle carrying
          // a path must not lose its tail unrecoverably (kit-adoption review).
          <span title={subtitle} className="shrink-[100] truncate text-meta text-[color:var(--text-muted)]">
            <span aria-hidden="true" className="mx-1.5 text-[color:var(--text-disabled)]">
              ·
            </span>
            {subtitle}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">{primaryAction}</div>
    </header>
  )
}
