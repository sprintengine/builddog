import React, { type JSX } from 'react'

import { InfoGlyph } from './CommonGlyphs'
import { LifecycleGlyph } from './LifecycleGlyph'

// Callout — a boxed note inside a panel's content (design-system/components/callout).
// `warning` and `danger` take the inline notice's own soft fill and role;
// `neutral`, `accent` and `success` stay content: a hairline box on the
// surface, the tone only in the glyph. Never a tinted field for news.

export type CalloutTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

const GROUND: Record<CalloutTone, string> = {
  neutral: 'bg-[color:var(--bg-surface)]',
  accent: 'bg-[color:var(--bg-surface)]',
  success: 'bg-[color:var(--bg-surface)]',
  warning: 'bg-[color:var(--tone-warn-soft)]',
  danger: 'bg-[color:var(--tone-error-soft)]',
}

// The glyph carries the tone, by shape as well as ink; the words stay neutral
// and readable. An accent and a success callout differ in both.
const GLYPH: Record<CalloutTone, React.ReactNode> = {
  neutral: null,
  accent: <InfoGlyph className="icon-sm text-[color:var(--accent-primary)]" />,
  success: <LifecycleGlyph state="done" live={false} />,
  warning: <LifecycleGlyph state="needs_input" live={false} />,
  danger: <LifecycleGlyph state="failed" live={false} />,
}

const GLYPH_INK: Record<CalloutTone, string> = {
  neutral: 'text-[color:var(--text-muted)]',
  accent: 'text-[color:var(--accent-primary)]',
  success: 'text-[color:var(--tone-good)]',
  warning: 'text-[color:var(--tone-warn)]',
  danger: 'text-[color:var(--tone-error)]',
}

export function Callout({
  tone = 'neutral',
  title,
  glyph,
  children,
  className,
}: {
  tone?: CalloutTone
  title?: React.ReactNode
  /** In place of the tone's own glyph, in the tone's ink. Neutral has none of its own. */
  glyph?: React.ReactNode
  children?: React.ReactNode
  className?: string
}): JSX.Element {
  const mark = glyph ?? GLYPH[tone]
  return (
    <div
      role={tone === 'danger' ? 'alert' : tone === 'warning' ? 'status' : 'note'}
      data-tone={tone}
      className={[
        'flex items-start gap-2.5 rounded-sm border border-[color:var(--border-subtle)] px-3 py-2 text-body text-[color:var(--text-default)]',
        GROUND[tone],
        className ?? '',
      ].join(' ')}
    >
      {mark ? (
        // As tall as the first line, so the glyph sits on it whatever wraps.
        <span aria-hidden="true" className={`flex h-[1lh] shrink-0 items-center ${GLYPH_INK[tone]}`}>
          {mark}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1 [overflow-wrap:anywhere]">
        {title !== undefined ? <div className="font-semibold text-[color:var(--text-strong)]">{title}</div> : null}
        {children !== undefined && children !== null ? <div className="min-w-0">{children}</div> : null}
      </div>
    </div>
  )
}
