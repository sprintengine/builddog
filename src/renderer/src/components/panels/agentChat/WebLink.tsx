import { Children, isValidElement, type ReactNode } from 'react'

import { saysItsAddress, siteMark } from '../../../../../shared/links/siteMark'
import { Tooltip } from '../../ui'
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

function words(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child)
      return isValidElement<{ children?: ReactNode }>(child) ? words(child.props.children) : ''
    })
    .join('')
}

/**
 * A web address in a chat: the site's mark, then the words. Words that are not
 * the address say it when the pointer rests on them, since the words are the
 * agent's and may name another place.
 */
export function WebLink({ href, children }: { href: string; children: ReactNode }) {
  const link = (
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
  if (saysItsAddress(words(children), href)) return link
  return (
    <Tooltip content={href} multiline wrapperClassName="inline">
      {link}
    </Tooltip>
  )
}
