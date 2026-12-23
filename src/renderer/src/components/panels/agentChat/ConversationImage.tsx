import { useState } from 'react'
import { LinkButton } from '../../ui'
import { isHomePath, useLocalImage } from './useLocalImage'
import { conversationImageSource } from '../../../../../shared/links/imageSource'
import { systemViewer, ViewablePicture } from './pictureViewer'
import { copy } from '../../../../../shared/copy'

// A picture the agent put in its reply — a screenshot it took, a chart it drew —
// shown rather than described. It is bounded so a full-resolution capture cannot
// push the conversation off screen. The click opens it in the picture viewer,
// which hands it on to where it lives: a file where the caller opens files, a
// web image in the browser, anything else in the operating system's viewer. A
// file that is gone says so
// in the place the picture would have been.
export function ConversationImage({
  src,
  alt,
  inLink = false,
  onOpenFile,
}: {
  src: string
  alt: string
  // Inside a link's label the link is the control; the image must not be a second one.
  inLink?: boolean
  // Opens an image file in the app; the OS viewer takes it where this answers false.
  onOpenFile?: (path: string) => boolean
}) {
  const source = conversationImageSource(src)
  const local = useLocalImage(source?.kind === 'path' ? source.path : null, { home: true })
  // A web image can still 404, and a broken-image glyph says less than the alt text.
  const [broken, setBroken] = useState<string>()
  // A web image waits for a click. The reply is the agent's text, and whatever
  // it read can steer that text: an image URL fetched on render is a request to
  // a host of the text's choosing, with anything it likes in the query string,
  // made before anyone has read the line. Local files and inline data make no
  // request, so they show at once.
  const [revealed, setRevealed] = useState<string>()
  const name =
    alt ||
    (source?.kind === 'path'
      ? (source.path.split(/[\\/]/u).at(-1) ?? source.path)
      : copy.panels.agentChat.conversationImage.image3)
  const unavailable = (reason: string) => (
    <span className="text-[color:var(--text-muted)]" title={source?.kind === 'path' ? source.path : undefined}>
      {alt ? copy.panels.agentChat.conversationImage.image(alt) : copy.panels.agentChat.conversationImage.image2}
      <span className="sr-only">{` — ${reason}`}</span>
    </span>
  )
  if (!source) return unavailable(copy.panels.agentChat.conversationImage.notAnImageThisApp)
  if (source.kind === 'path' && (!local.resolved || local.failed))
    return unavailable(copy.panels.agentChat.conversationImage.theImageIsNoLonger)
  if (source.kind === 'web' && revealed !== source.url) {
    let host = source.url
    try {
      host = new URL(source.url).host
    } catch {
      /* The full URL is a readable fallback. */
    }
    const label = copy.panels.agentChat.conversationImage.imageLoadFrom(alt, host)
    return inLink ? (
      <span className="text-[color:var(--text-muted)]">{label}</span>
    ) : (
      <LinkButton ink="quiet" underline="always" title={source.url} onClick={() => setRevealed(source.url)}>
        {label}
      </LinkButton>
    )
  }
  const url = source.kind === 'path' ? local.src : source.url
  if (!url)
    return (
      <span className="text-[color:var(--text-muted)]">
        {alt || copy.panels.agentChat.conversationImage.loadingImage}
      </span>
    )
  if (broken === url) return unavailable(copy.panels.agentChat.conversationImage.theImageCouldNotBe2)
  const className = 'block max-h-80 max-w-full object-contain'
  if (inLink)
    return (
      <img
        src={url}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(url)}
        className={className}
      />
    )
  const { resolved } = local
  const words = copy.panels.agentChat.pictureViewer
  const elsewhere =
    source.kind === 'web'
      ? { label: words.openInTheBrowser, open: () => void window.api.openExternal(source.url) }
      : // A `~/` path is expanded only by main, so the picture opens in the
        // system viewer rather than as a file the app would look up as typed.
        source.kind === 'path' && resolved && !isHomePath(resolved) && onOpenFile
        ? { label: words.openInATab, open: () => void (onOpenFile(resolved) || systemViewer(url, name).open()) }
        : systemViewer(url, name)
  return (
    <ViewablePicture
      src={url}
      name={name}
      alt={alt}
      label={copy.panels.agentChat.conversationImage.open(name)}
      elsewhere={elsewhere}
      className="my-2 w-fit max-w-full"
      imageClassName={className}
      onError={() => setBroken(url)}
    />
  )
}
