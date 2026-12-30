import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { readVisualTheme } from '../../lib/visual/visualDocument'
import type { VisualPickerRef } from '../../lib/visual/visualPicker'
import { rememberedVisualHeight, rememberVisualHeight } from '../../lib/visual/visualHeights'
import {
  clampVisualHeight,
  linkToOpen,
  pressedInFrame,
  readSealedVisualMessage,
} from '../../lib/visual/sealedVisualMessages'
import { pointInWindow } from '../../lib/visual/visualRightClick'
import { SEALED_VISUAL_CHANNEL } from '../../../../shared/sealed-visual'
import { VISUAL_PICK_TIMEOUT_MS, type VisualPick } from '../../../../shared/visual-pick'
import { DESKTOP_VISUAL_HOST_URL, VISUAL_HOST_PATH } from '../../../../shared/sealed-visual-host'
import { clientSupports } from '../../clientCapabilities'
import { webAppUrl } from '../../web/webLocation'
import { VISUAL_FRAME_MAX_HEIGHT } from './VisualFrame'

// A ```visual block that runs its own script, drawn as part of the reply the
// way a static one is (`VisualFrame`): no border or background, as tall as its
// content up to a cap. What differs is the seal (`shared/sealed-visual-document.ts`):
// scripts on and no origin of its own (it runs in a page that is served for it,
// `shared/sealed-visual-host.ts`), so the app can neither read the frame
// nor be read by it, and the two speak only by message.
//
// A frame with scripts is a live page, so one exists only while it is near the
// view: none is made for a block far down a transcript until it is scrolled
// close, and one scrolled far away is taken down, leaving a box of its last
// height so the reply does not move. A long transcript of visuals therefore
// holds a few running pages at a time, not one per visual. A frame scrolled
// back starts over: what it held in its script is not kept.

/** The only sandbox token a sealed visual gets. Never `allow-same-origin`, popups, top navigation, forms or modals. */
export const SEALED_VISUAL_SANDBOX = 'allow-scripts'

/**
 * Where the page that the visual runs in is: the shell's in a desktop window,
 * else beside the app's own (web/webLocation.ts). An embedded chat has no shell
 * at all, which `clientSupports` reads as a desktop's, so that is asked first.
 */
function visualHostUrl(): string {
  return window.api && clientSupports('extension-frame-staging')
    ? DESKTOP_VISUAL_HOST_URL
    : webAppUrl(`.${VISUAL_HOST_PATH}`)
}

/** What the box holds before its frame has reported a height. */
const RESERVED_HEIGHT = 160

/** How far outside the scroller's view a frame is made, and kept. */
const NEAR_MARGIN = '600px 0px'

function scrollingAncestor(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if (overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') return node
  }
  return null
}

function defaultOpenLink(url: string): void {
  void window.api?.openExternal(url)
}

export function SealedVisualFrame({
  html,
  title,
  appearance,
  maxHeight = VISUAL_FRAME_MAX_HEIGHT,
  onOpenLink = defaultOpenLink,
  onHeight,
  pickerRef,
  onRightClick,
}: {
  /** The sealed document (`buildScriptedVisualDocument`), handed to the page that runs it. */
  html: string
  /** Accessible name. */
  title: string
  /** The window's appearance; a change is posted to the running frame as its theme. */
  appearance: string
  maxHeight?: number
  /** Opens a web address outside the app. */
  onOpenLink?: (url: string) => void
  /** Told each height that the frame reports, within the cap. */
  onHeight?: (height: number) => void
  /** Filled with what asks the frame which element is at a point of it. */
  pickerRef?: VisualPickerRef
  /** Told of a right-click in the frame, at a point of the window. Without it the frame keeps its right-clicks. */
  onRightClick?: (at: { x: number; y: number }) => void
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const lastOpenedAt = useRef<number | null>(null)
  // The points asked about and not yet answered, by the id each went under.
  const asked = useRef(new Map<number, (pick: VisualPick | null) => void>())
  const lastAsked = useRef(0)
  // Without an observer to say otherwise, the frame is made at once.
  const [near, setNear] = useState(() => typeof IntersectionObserver !== 'function')
  // A box made again for a document already drawn starts at the height that
  // its frame last reported, so the reply does not move while the frame loads.
  const [height, setHeight] = useState<number | null>(() => rememberedVisualHeight(html))

  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (entry) setNear(entry.isIntersecting)
      },
      { root: scrollingAncestor(host), rootMargin: NEAR_MARGIN },
    )
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const postTheme = useCallback(() => {
    const target = frameRef.current?.contentWindow
    if (!target) return
    // The frame has no origin to name, so `*`; what is sent is the window's
    // public colours and nothing else.
    target.postMessage({ channel: SEALED_VISUAL_CHANNEL, type: 'theme', ...readVisualTheme() }, '*')
  }, [])

  const wantsRightClicks = onRightClick !== undefined
  const postRightClicks = useCallback(() => {
    const message = { channel: SEALED_VISUAL_CHANNEL, type: 'right-clicks', wanted: wantsRightClicks }
    frameRef.current?.contentWindow?.postMessage(message, '*')
  }, [wantsRightClicks])
  const rightClickRef = useRef(onRightClick)
  useEffect(() => {
    rightClickRef.current = onRightClick
  })

  // The page is loaded and listening: it is handed the visual, then the theme.
  const draw = useCallback(() => {
    frameRef.current?.contentWindow?.postMessage({ channel: SEALED_VISUAL_CHANNEL, type: 'draw', html, title }, '*')
    postTheme()
    if (wantsRightClicks) postRightClicks()
  }, [html, title, postTheme, wantsRightClicks, postRightClicks])

  // The document was built in the theme of its first draw; a switch after
  // that is told to the frame rather than rebuilding it.
  useEffect(() => {
    if (near) postTheme()
  }, [appearance, near, postTheme])

  useEffect(() => {
    if (near) postRightClicks()
  }, [near, postRightClicks])

  // The frame may run any script, so it may never answer: a question waits a
  // moment and then counts as nothing found.
  useImperativeHandle(
    pickerRef,
    () => (x, y) =>
      new Promise((resolve) => {
        const target = frameRef.current?.contentWindow
        if (!target) return resolve(null)
        const id = ++lastAsked.current
        const answer = (pick: VisualPick | null) => {
          window.clearTimeout(timer)
          asked.current.delete(id)
          resolve(pick)
        }
        const timer = window.setTimeout(() => answer(null), VISUAL_PICK_TIMEOUT_MS)
        asked.current.set(id, answer)
        target.postMessage({ channel: SEALED_VISUAL_CHANNEL, type: 'pick-at', id, x, y }, '*')
      }),
    [],
  )

  useEffect(() => {
    if (!near) return
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current
      if (!frame || event.source === null || event.source !== frame.contentWindow) return
      const message = readSealedVisualMessage(event.data)
      if (!message) return
      if (message.type === 'height') {
        const next = clampVisualHeight(message.height, maxHeight)
        if (next === null) return
        rememberVisualHeight(html, next)
        onHeight?.(next)
        setHeight((current) => (current !== null && Math.abs(current - next) <= 1 ? current : next))
        return
      }
      if (message.type === 'picked') {
        asked.current.get(message.id)?.(message.element)
        return
      }
      const press = { frame, document, userActivation: navigator.userActivation }
      if (message.type === 'right-click') {
        // Its script could send one at any time, and a menu takes the keyboard.
        if (pressedInFrame(press)) rightClickRef.current?.(pointInWindow(frame, message))
        return
      }
      const now = Date.now()
      const link = linkToOpen(message.href, {
        ...press,
        now,
        lastOpenedAt: lastOpenedAt.current,
      })
      if (!link) return
      lastOpenedAt.current = now
      onOpenLink(link)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [near, maxHeight, onOpenLink, onHeight, html])

  const boxHeight = Math.min(height ?? RESERVED_HEIGHT, maxHeight)
  return (
    <div ref={hostRef} className="block w-full min-w-0" style={{ height: boxHeight }} data-sealed-visual="">
      {near ? (
        <iframe
          // A new document is a new frame: main refuses any navigation of a
          // sealed one, the app's own included.
          key={html}
          ref={frameRef}
          sandbox={SEALED_VISUAL_SANDBOX}
          src={visualHostUrl()}
          title={title}
          referrerPolicy="no-referrer"
          onLoad={draw}
          className="block h-full w-full min-w-0 border-0 bg-transparent"
          data-visual-frame=""
        />
      ) : null}
    </div>
  )
}
