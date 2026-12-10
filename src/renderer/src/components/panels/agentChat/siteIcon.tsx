import { useState, type JSX } from 'react'

import { ToolKindGlyph } from '../../ui/ToolKindGlyph'

// The small icon of the site that a link goes to, drawn in front of the link
// in a message and on the card of a page that an agent used, so where a link
// leads reads at a glance. It is asked of the site itself, at the site's own
// `/favicon.ico`, and never of a service that collects icons: that service
// would learn every link that anyone read. A site with no icon there, or a
// window whose policy refuses images from other sites (a browser tab on a
// BuildDog), shows the globe instead.

// Sites whose icon failed once in this window are not asked again.
const missing = new Set<string>()

/** The address of a link's site icon, or null for a link that is not on the web. */
export function siteIconUrl(href: string): string | null {
  try {
    const url = new URL(href)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return `${url.origin}/favicon.ico`
  } catch {
    return null
  }
}

export function SiteIcon({ href, className = 'icon-xs' }: { href: string; className?: string }): JSX.Element {
  const src = siteIconUrl(href)
  const [failed, setFailed] = useState(() => src === null || missing.has(src))
  if (failed || !src) return <ToolKindGlyph kind="web" className={`${className} shrink-0`} />
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      data-site-icon=""
      referrerPolicy="no-referrer"
      loading="lazy"
      draggable={false}
      className={`${className} shrink-0 rounded-xs object-contain`}
      onError={() => {
        missing.add(src)
        setFailed(true)
      }}
    />
  )
}
