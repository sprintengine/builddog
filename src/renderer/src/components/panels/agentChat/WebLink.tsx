import type { ReactNode } from 'react'

import { siteMark } from '../../../../../shared/links/siteMark'
import { FOCUS_RING_CLASS } from '../../ui/tokens'
import { ToolKindGlyph } from '../../ui/ToolKindGlyph'

/** The mark of the site that a link goes to, in the ink of the words beside it. Nothing for a link that is not on the web. */
export function SiteMark({ href, className = '' }: { href: string; className?: string }) {
  const mark = siteMark(href)
  if (!mark) return null
  if (mark === 'web') return <ToolKindGlyph kind="web" className={className} />
  return (
    <svg data-site-mark="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d={mark.path} />
    </svg>
  )
}

/** A web address in a chat: the site's mark, then the words. */
export function WebLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`underline text-[color:var(--sem-color-accent-primary)] ${FOCUS_RING_CLASS}`}
    >
      <SiteMark href={href} className="mr-1 inline icon-xs align-[-0.125em]" />
      {children}
    </a>
  )
}
