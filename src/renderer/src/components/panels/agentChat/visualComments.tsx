import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { quoteLabel, visualKey } from '../../../../../shared/chat-quotes'
import { visualCitation, visualSpot, type CommentedVisual, type VisualPick } from '../../../../../shared/visual-pick'
import { copy } from '../../../../../shared/copy'
import { Badge, IconButton, MediaButton, SendButton, Tooltip } from '../../ui'
import { isImeKey } from '../../../utils/imeKey'
import { CommentGlyph } from '../../ui/CommentGlyph'
import { SendGlyph } from '../../ui/ComposerGlyphs'
import { QuoteLinkButton } from '../../ui/LinkButton'
import { QUOTE_NUMBER_CLASS, QUOTE_NUMBER_FILL } from './chatQuotes'
import { quoteSourceOf, QUOTE_SOURCE_ATTRIBUTE } from './quoteAnchors'
import { VisualCommentsContext, type VisualComment, type VisualCommentState } from './visualCommentStore'

// Comments on a mock-up, a diagram or a picture, in the viewer that it opens
// larger in. With Comment on, the visual is covered by a layer that takes the
// clicks: one on a button in a mock-up comments on the button and does not press
// it. The layer asks what is under the pointer, outlines it, and a click puts a
// numbered comment there and opens the same editor that a quote has. The
// comments are quotes in the chat's draft (`shared/chat-quotes.ts`, `visual`),
// so they go together with the next message, or at once with Send.
//
// Outside a chat, or in one that cannot take quotes, there is nothing to
// comment into and the viewer offers none of this.

/** What is under a point, asked with the point as a share of the visual (0 to 1) and on the screen. */
export type PickOnVisual = (
  share: { x: number; y: number },
  screen: { x: number; y: number },
) => Promise<{ pick: VisualPick; size: { width: number; height: number } } | null>

const NOTHING: VisualCommentState = { comments: [], sends: 0 }
const subscribeNothing = () => () => undefined
const readNothing = () => NOTHING

/** The reply that `element` is part of, whose turn a comment on its visual goes back to. */
export function turnOfElement(element: Element | null): string | null {
  return quoteSourceOf(element)?.getAttribute(QUOTE_SOURCE_ATTRIBUTE) ?? null
}

/** The visual that a comment is on, where the transcript draws it now: what opens it, or the picture itself. */
export function drawnVisual(transcript: Element, key: string): Element | null {
  for (const opener of transcript.querySelectorAll('[data-visual-source]'))
    if (opener.getAttribute('data-visual-source') === key) return opener
  for (const picture of transcript.querySelectorAll('img[data-chat-picture]'))
    if (visualKey(picture.getAttribute('src') ?? '') === key) return picture
  return null
}

/** The viewer's Comment and Send buttons, and the layer that goes over the visual. */
export function useVisualComments(
  visual: CommentedVisual,
  onClose: () => void,
  pick?: PickOnVisual,
): { actions: ReactNode; layer: ReactNode } {
  const chat = useContext(VisualCommentsContext)
  const { comments, sends } = useSyncExternalStore(
    chat?.subscribe ?? subscribeNothing,
    chat?.read ?? readNothing,
    chat?.read ?? readNothing,
  )
  const [commenting, setCommenting] = useState(false)
  const key = useMemo(() => visualKey(visual.content), [visual.content])
  const here = comments.filter((comment) => comment.visual.key === key)

  // Sent, from here or from a comment's editor: the answer is in the chat.
  const sentBefore = useRef(sends)
  useEffect(() => {
    if (sentBefore.current === sends) return
    sentBefore.current = sends
    onClose()
  }, [sends, onClose])

  // Escape puts the pointer back to normal before it closes the viewer. On the
  // document, so it is heard before the dialog's own on the window.
  useEffect(() => {
    if (!commenting) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || isImeKey(event)) return
      // An open comment editor closes first, wherever in it the keyboard is.
      if (document.querySelector('[data-quote-editor]')) return
      event.preventDefault()
      setCommenting(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [commenting])

  if (!chat) return { actions: null, layer: null }
  const words = copy.panels.agentChat.visualComments
  return {
    actions: (
      <>
        {here.length ? (
          <Tooltip content={words.send(here.length)}>
            <SendButton
              size="sm"
              aria-label={words.send(here.length)}
              className="relative mr-1 w-control-sm shrink-0"
              onClick={() => chat.send()}
            >
              <SendGlyph className="icon-sm" />
              <Badge count={here.length} corner decorative />
            </SendButton>
          </Tooltip>
        ) : null}
        <Tooltip content={commenting ? words.stopHint : words.commentHint}>
          {/* Its state is its ink and not a filled square, which would put the bubble in a box. */}
          <IconButton
            size="sm"
            tone="subtle"
            aria-label={words.comment}
            aria-pressed={commenting}
            className={commenting ? '!text-[color:var(--accent-primary)]' : ''}
            onClick={() => setCommenting(!commenting)}
          >
            <CommentGlyph className="icon-sm" />
          </IconButton>
        </Tooltip>
      </>
    ),
    layer: (
      <CommentLayer
        commenting={commenting}
        comments={here}
        pick={pick}
        onComment={(at, anchor) => chat.comment(visualCitation(visual, at), anchor)}
        onEdit={(comment, from, fresh) => chat.edit(comment.token, from, ...(fresh ? [{ fresh }] : []))}
      />
    ),
  }
}

type Found = Awaited<ReturnType<PickOnVisual>>

function CommentLayer({
  commenting,
  comments,
  pick,
  onComment,
  onEdit,
}: {
  commenting: boolean
  comments: readonly VisualComment[]
  pick?: PickOnVisual
  onComment: (
    at: { spot: { x: number; y: number }; pick: VisualPick | null } | null,
    anchor: { left: number; right: number; top: number; bottom: number },
  ) => void
  onEdit: (comment: VisualComment, from: HTMLElement, fresh?: boolean) => void
}) {
  const words = copy.panels.agentChat.visualComments
  const layerRef = useRef<HTMLDivElement | null>(null)
  const [outlined, setOutlined] = useState<Found>(null)
  // The latest place asked about: an answer to an earlier one is dropped.
  const asking = useRef(0)
  const frame = useRef(0)
  const picking = useRef(false)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const commentingRef = useRef(commenting)
  useEffect(() => {
    commentingRef.current = commenting
    return () => {
      commentingRef.current = false
    }
  }, [commenting])

  const shareOf = useCallback((event: { clientX: number; clientY: number }) => {
    const box = layerRef.current?.getBoundingClientRect()
    if (!box?.width || !box.height) return null
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
  }, [])

  const clear = () => {
    asking.current++
    cancelAnimationFrame(frame.current)
    setOutlined(null)
  }

  const onPointerMove = (event: PointerEvent) => {
    if (!pick) return
    const screen = { x: event.clientX, y: event.clientY }
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const share = shareOf({ clientX: screen.x, clientY: screen.y })
      if (!share) return
      const mine = ++asking.current
      void pick(share, screen).then((found) => {
        if (asking.current === mine) setOutlined(found)
      })
    })
  }

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (picking.current) return
    // The second press of a double click makes no second comment. It closed the
    // first one's editor, as a press outside it does, so that opens again.
    if (event.detail > 1) {
      const newest = comments.reduce<VisualComment | null>(
        (last, each) => (last && last.n > each.n ? last : each),
        null,
      )
      const pin = newest && layerRef.current?.querySelector<HTMLElement>(`[data-visual-pin="${newest.n}"]`)
      if (newest && pin) onEdit(newest, pin, !newest.comment)
      return
    }
    const box = event.currentTarget.getBoundingClientRect()
    // Pressed from the keyboard, which points nowhere: a comment on the whole.
    if (event.detail === 0) {
      onComment(null, { left: box.left, right: box.right, top: box.top, bottom: box.top })
      return
    }
    const screen = { x: event.clientX, y: event.clientY }
    const share = shareOf(event)
    if (!share) return
    const spot = visualSpot(share, { width: 1, height: 1 })
    // Clear of the pin, which stands on the click.
    const anchor = { left: screen.x, right: screen.x, top: screen.y - PIN_PX, bottom: screen.y }
    if (!pick) {
      onComment({ spot, pick: null }, anchor)
      return
    }
    picking.current = true
    void pick(share, screen)
      .then((found) => {
        // Closed, or no longer commenting, while a busy visual took its time.
        if (commentingRef.current) onComment({ spot, pick: found?.pick ?? null }, anchor)
      })
      .finally(() => {
        picking.current = false
      })
  }

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0" data-visual-comments="">
      {commenting ? (
        <MediaButton
          aria-label={words.commentOnWhole}
          className="pointer-events-auto absolute inset-0 h-full w-full cursor-crosshair !rounded-none !border-transparent bg-transparent"
          onPointerMove={onPointerMove}
          onPointerLeave={clear}
          onClick={onClick}
        />
      ) : null}
      {commenting && outlined ? (
        <div
          aria-hidden="true"
          data-visual-outline=""
          className="absolute rounded-xs border border-[color:var(--accent-primary)] bg-[color:var(--accent-primary-soft)]"
          style={outlineStyle(outlined)}
        />
      ) : null}
      {comments.map((comment) =>
        comment.visual.spot ? (
          <QuoteLinkButton
            key={comment.token}
            data-visual-pin={comment.n}
            size="inherit"
            aria-label={words.editComment(comment.n, quoteLabel(comment))}
            className="pointer-events-auto absolute -translate-y-full"
            style={{ left: `${comment.visual.spot.x}%`, top: `${comment.visual.spot.y}%` }}
            onClick={(event) => onEdit(comment, event.currentTarget)}
          >
            <span
              aria-hidden="true"
              className={`${QUOTE_NUMBER_CLASS} ${QUOTE_NUMBER_FILL.draft} !px-2 !py-1 !text-meta`}
            >
              {comment.n}
            </span>
          </QuoteLinkButton>
        ) : null,
      )}
    </div>
  )
}

/** A pin's height. */
const PIN_PX = 20

function outlineStyle({ pick, size }: NonNullable<Found>) {
  // Held to the visual: a sealed one says its own boxes, and may say any.
  const clamp = (value: number, of: number) => Math.min(100, Math.max(0, (value / of) * 100))
  const { x, y, width, height } = pick.rect
  const left = clamp(x, size.width)
  const top = clamp(y, size.height)
  return {
    left: `${left}%`,
    top: `${top}%`,
    width: `${clamp(x + width, size.width) - left}%`,
    height: `${clamp(y + height, size.height) - top}%`,
  }
}
