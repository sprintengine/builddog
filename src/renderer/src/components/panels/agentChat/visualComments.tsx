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
  type RefObject,
} from 'react'
import { quoteLabel, visualKey } from '../../../../../shared/chat-quotes'
import { visualCitation, visualSpot, type CommentedVisual, type VisualPick } from '../../../../../shared/visual-pick'
import { copy } from '../../../../../shared/copy'
import { Badge, IconButton, MediaButton, SendButton, Tooltip } from '../../ui'
import { ContextMenu, MenuDivider, MenuItem } from '../../ui/ContextMenu'
import { pictureBytes, type ClipboardImage } from '../../../utils/clipboardImage'
import { copyToClipboardWithToast } from '../../../utils/copyToClipboardWithToast'
import { isImeKey } from '../../../utils/imeKey'
import { selectionClipboard, type SelectionClipboard } from '../../../utils/selectionToMarkdown'
import { CommentGlyph } from '../../ui/CommentGlyph'
import { SendGlyph } from '../../ui/ComposerGlyphs'
import { QuoteLinkButton } from '../../ui/LinkButton'
import { QUOTE_NUMBER_CLASS, QUOTE_NUMBER_FILL } from './chatQuotes'
import { messageLinkAt } from './messageCopyMenu'
import { quoteSourceOf, QUOTE_SOURCE_ATTRIBUTE } from './quoteAnchors'
import {
  VisualCommentsContext,
  type VisualComment,
  type VisualComments,
  type VisualCommentState,
} from './visualCommentStore'

// Comments on a mock-up, a diagram or a picture, in the viewer that it opens
// larger in. With Comment on, the visual is covered by a layer that takes the
// clicks: one on a button in a mock-up comments on the button and does not press
// it. The layer asks what is under the pointer, outlines it, and a click puts a
// numbered comment there and opens the same editor that a quote has. The
// comments are quotes in the chat's draft (`shared/chat-quotes.ts`, `visual`),
// so they go together with the next message, or at once with Send.
//
// A right-click offers the same without turning Comment on: a menu whose first
// item puts the comment on the part that was under the pointer. What can be
// copied there is in the menu too, since it takes the place of the window's own
// (`main/app-window-context-menu.ts`). A right-click that something in the visual
// answers itself, such as a file link, is left to it. One inside a page's frame
// never reaches this page, so the frame hands on its place (`onRightClick`).
//
// A double-click on a drawing or a picture starts the comment at once. In a
// document or a page it selects a word, as it does anywhere else, and in a
// visual that runs a script it is the script's.
//
// Outside a chat, or in one that cannot take quotes, there is nothing to
// comment into and the viewer offers none of this.

/** What is under a point, asked with the point as a share of the visual (0 to 1) and on the screen. */
export type PickOnVisual = (
  share: { x: number; y: number },
  screen: { x: number; y: number },
) => Promise<{ pick: VisualPick; size: { width: number; height: number } } | null>

type Point = { x: number; y: number }

/** Leaves the comment that a right-click or a double-click was for. */
export type LeaveComment = (options?: { emptyGoes: boolean }) => void

/** What a right-click can copy: each is null where there is none. */
type Copyable = {
  link: ReturnType<typeof messageLinkAt>
  words: SelectionClipboard | null
  picture: ClipboardImage | null
}

type RightClicked = Point & { key: string; leave: LeaveComment; copyable: Copyable | null }

/** What holds a visual that can be commented on: the larger view of it, or an open artifact. */
const VIEWER = '[role="dialog"], [data-artifact-open]'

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

/**
 * The viewer's Comment and Send buttons, and the layer that goes over the visual.
 * The layer stands beside the visual in one box, and a right-click anywhere in
 * that box opens the comment menu. The last two are for a visual that this page
 * hears no right-click from, and for one that has a menu of its own; neither is
 * there where nobody can comment.
 */
export function useVisualComments(
  /** `picture` is where a picture's bytes are, when its content is a name for it. */
  visual: CommentedVisual & { picture?: string | null },
  onClose: () => void,
  pick?: PickOnVisual,
  /** Whether a double-click on it starts a comment there: not where it selects a word. */
  byDoubleClick = true,
): {
  actions: ReactNode
  layer: ReactNode
  /** Opens the menu for a right-click in a frame, at a point of the window. */
  onRightClick?: (at: Point) => void
  /** Starts a comment for a double-click in a frame, at a point of the window. */
  onDoubleClick?: (at: Point) => void
  /** What a menu's own "Leave a comment" does, asked for at the right-click. */
  commentAt?: (at: Point) => LeaveComment | null
} {
  const chat = useContext(VisualCommentsContext)
  const { comments, sends } = useSyncExternalStore(
    chat?.subscribe ?? subscribeNothing,
    chat?.read ?? readNothing,
    chat?.read ?? readNothing,
  )
  const [commenting, setCommenting] = useState(false)
  const key = useMemo(() => visualKey(visual.content), [visual.content])
  const here = comments.filter((comment) => comment.visual.key === key)
  const comment: VisualComments['comment'] = (...given) => {
    if (!chat) return
    const picture = visual.picture ?? (visual.kind === 'picture' ? visual.content : null)
    if (picture) chat.notePicture(key, picture)
    chat.comment(...given)
  }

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
      // So does an open menu.
      if (document.querySelector('[data-quote-editor], [role="menu"]')) return
      event.preventDefault()
      setCommenting(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [commenting])

  const layerRef = useRef<HTMLDivElement | null>(null)
  const [rightClicked, setRightClicked] = useState<RightClicked | null>(null)
  const closeMenu = useCallback(() => setRightClicked(null), [])

  const commentAt = (at: Point): LeaveComment | null => {
    const share = shareOf(layerRef.current, at)
    if (!chat || !share) return null
    // Asked now and not when the item is chosen: the visual may have moved on by then.
    const found = pick ? pick(share, at) : Promise.resolve(null)
    return (options) =>
      void found.then((answer) => {
        const box = layerRef.current?.getBoundingClientRect()
        if (!box) return
        // Where the place is by now, should the visual have been scrolled under its menu.
        const now = { x: box.left + share.x * box.width, y: box.top + share.y * box.height }
        comment(
          visualCitation(visual, { spot: visualSpot(share, WHOLE), pick: answer?.pick ?? null }),
          clearOfPin(now),
          ...(options ? [options] : []),
        )
      })
  }

  const onRightClick = (at: Point, copyable: Copyable | null = null) => {
    const leave = commentAt(at)
    if (!leave) return
    // The menu gives the keyboard back to what had it. A frame that the press
    // was in keeps every key to itself, Escape too, so the dialog takes it.
    const focused = document.activeElement
    if (focused instanceof HTMLIFrameElement) focused.closest<HTMLElement>(VIEWER)?.focus()
    setRightClicked({ ...at, key, leave, copyable })
  }

  const onContextMenu = (event: globalThis.MouseEvent) => {
    const layer = layerRef.current
    const area = layer?.parentElement
    if (!chat || !layer || !area || event.defaultPrevented || !(event.target instanceof Node)) return
    const at = { x: event.clientX, y: event.clientY }
    if (area.contains(event.target)) {
      const under = document.elementsFromPoint(at.x, at.y).find((each) => area.contains(each) && !layer.contains(each))
      const image = under?.closest('img')
      const picture = image ? pictureBytes(image.src) : null
      // One that only the window's own menu can copy keeps that menu.
      if (image && !picture) return
      event.preventDefault()
      // Words can be selected from the visual out into the room around it.
      const words = selectionClipboard(document.getSelection(), area.closest(VIEWER) ?? area)
      onRightClick(at, { link: messageLinkAt(under ?? null), words, picture })
      return
    }
    // The menu key, with the keyboard on the viewer and not in the visual: a comment on the whole.
    if (event.button === 2 || event.ctrlKey || !event.target.contains(area)) return
    event.preventDefault()
    setRightClicked({
      ...at,
      key,
      copyable: null,
      leave: () => {
        const box = layerRef.current?.getBoundingClientRect()
        if (box) comment(visualCitation(visual, null), topOf(box))
      },
    })
  }
  const onDoubleClick = (at: Point) => commentAt(at)?.({ emptyGoes: true })
  const onDoubleClicked = (event: globalThis.MouseEvent) => {
    const layer = layerRef.current
    const area = layer?.parentElement
    if (!byDoubleClick || !layer || !area || event.defaultPrevented || !(event.target instanceof Element)) return
    // With Comment on the layer takes the clicks itself, and a pin or a link answers its own.
    if (!area.contains(event.target) || layer.contains(event.target) || event.target.closest('a, button')) return
    event.preventDefault()
    // The press selected the word under it, which nobody asked for.
    document.getSelection()?.removeAllRanges()
    onDoubleClick({ x: event.clientX, y: event.clientY })
  }
  // On the document, so that whatever in the visual answers a click has done so first.
  const heard = useRef({ onContextMenu, onDoubleClicked })
  useEffect(() => {
    heard.current = { onContextMenu, onDoubleClicked }
  })
  const inChat = chat !== null
  useEffect(() => {
    if (!inChat) return
    const contextMenu = (event: globalThis.MouseEvent) => heard.current.onContextMenu(event)
    const doubleClick = (event: globalThis.MouseEvent) => heard.current.onDoubleClicked(event)
    document.addEventListener('contextmenu', contextMenu)
    document.addEventListener('dblclick', doubleClick)
    return () => {
      document.removeEventListener('contextmenu', contextMenu)
      document.removeEventListener('dblclick', doubleClick)
    }
  }, [inChat])

  if (!chat) return { actions: null, layer: null }
  // A menu opened on one picture is not another's.
  const menu = rightClicked?.key === key ? rightClicked : null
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
    onRightClick: (at) => onRightClick(at),
    ...(byDoubleClick ? { onDoubleClick } : {}),
    commentAt,
    layer: (
      <CommentLayer
        layerRef={layerRef}
        menu={menu ? <CommentMenu name={visual.name} {...menu} onClose={closeMenu} /> : null}
        commenting={commenting}
        comments={here}
        pick={pick}
        onComment={(at, anchor) => comment(visualCitation(visual, at), anchor)}
        onEdit={(comment, from, fresh) => chat.edit(comment.token, from, ...(fresh ? [{ fresh }] : []))}
      />
    ),
  }
}

/** The menu item that every visual's menu starts with. */
export function LeaveCommentItem({ leave, onClose }: { leave: LeaveComment; onClose: () => void }) {
  return (
    <MenuItem
      onClick={() => {
        onClose()
        leave()
      }}
    >
      {copy.panels.agentChat.visualComments.leaveComment}
    </MenuItem>
  )
}

function CommentMenu({ name, x, y, leave, copyable, onClose }: RightClicked & { name: string; onClose: () => void }) {
  const words = copy.panels.agentChat.messageCopyMenu
  const { link, words: selected, picture } = copyable ?? {}
  const item = (label: string, act: () => void) => (
    <MenuItem
      onClick={() => {
        onClose()
        act()
      }}
    >
      {label}
    </MenuItem>
  )
  return (
    <ContextMenu x={x} y={y} ariaLabel={name} onClose={onClose}>
      <LeaveCommentItem leave={leave} onClose={onClose} />
      {link || selected || picture ? <MenuDivider /> : null}
      {link
        ? item(
            link.kind === 'web' ? words.copyLink : words.copyEmailAddress,
            () => void copyToClipboardWithToast(link.href),
          )
        : null}
      {selected
        ? item(words.copySelection, () => void copyToClipboardWithToast(selected.text, { html: selected.html }))
        : null}
      {picture
        ? item(
            copy.panels.composerAttachmentStrip.copyImage,
            () => void copyToClipboardWithToast('', { image: () => picture }),
          )
        : null}
    </ContextMenu>
  )
}

type Found = Awaited<ReturnType<PickOnVisual>>

/** A point of the window as a share of the visual that `layer` covers. */
function shareOf(layer: Element | null, at: Point): Point | null {
  const box = layer?.getBoundingClientRect()
  if (!box?.width || !box.height) return null
  return { x: (at.x - box.left) / box.width, y: (at.y - box.top) / box.height }
}

const WHOLE = { width: 1, height: 1 }

/** Where a comment's editor opens: clear of the pin, which stands on the point. */
const clearOfPin = ({ x, y }: Point) => ({ left: x, right: x, top: y - PIN_PX, bottom: y })

/** Where the editor of a comment on the whole opens. */
const topOf = (box: DOMRect) => ({ left: box.left, right: box.right, top: box.top, bottom: box.top })

function CommentLayer({
  layerRef,
  menu,
  commenting,
  comments,
  pick,
  onComment,
  onEdit,
}: {
  layerRef: RefObject<HTMLDivElement | null>
  /** The menu that a right-click opened. */
  menu: ReactNode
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
      const share = shareOf(layerRef.current, screen)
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
      onComment(null, topOf(box))
      return
    }
    const screen = { x: event.clientX, y: event.clientY }
    const share = shareOf(layerRef.current, screen)
    if (!share) return
    const spot = visualSpot(share, WHOLE)
    const anchor = clearOfPin(screen)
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
    // Under an open menu the layer takes the pointer: a press in a frame is not
    // heard out here, and would leave the menu standing.
    <div ref={layerRef} className={`absolute inset-0 ${menu ? '' : 'pointer-events-none'}`} data-visual-comments="">
      {menu}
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
