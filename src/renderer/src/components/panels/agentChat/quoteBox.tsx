import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'

import { copy } from '../../../../../shared/copy'
import { quoteKeyOf } from '../../../../../shared/quote-key'
import { isImeKey } from '../../../utils/imeKey'
import { OVERLAY_SURFACE_CLASS } from '../../ui/tokens'
import { QuoteCommentField } from './chatQuotes'
import { paintQuotes } from './quoteHighlights'
import {
  anchorOfRange,
  placeQuoteToolbar,
  quoteForSelection,
  readQuotableSelection,
  selectionAfterScroll,
  type QuotableSelection,
  type SelectionAnchor,
  type SelectionQuote,
} from './quoteSelection'

// The comment box that opens under selected words by itself (owner ruling
// 2026-12-31). It opens without the keyboard and without touching the
// selection, so ⌘C, ⌘A, a longer selection and a right-click do what they
// would do without it. The first character that is typed goes into it, and so
// does a click. Nothing is quoted before the comment is saved, so a box that
// is closed empty leaves the chat as it was.

export type QuoteBoxHandle = {
  /** Writes in it, from a key that was pressed while the keyboard was elsewhere. */
  type: (text: string) => void
  /** Quotes with what is written so far. */
  quote: () => void
  /** What a press outside it does: quotes where there is a comment, and closes where there is none. */
  leave: () => void
  /** Closes it where nothing is written in it. */
  dismiss: () => void
  contains: (node: EventTarget | null) => boolean
}

export const QuoteBox = forwardRef<
  QuoteBoxHandle,
  {
    anchor: SelectionAnchor
    /** Quotes the words. False when that could not be done, which has been said; the box then stays, with what is written in it. */
    onQuote: (comment: string, send: boolean) => boolean | Promise<boolean>
    onClose: () => void
    /** Told as it takes the keyboard, which ends the selection of the words. */
    onEngaged: () => void
  }
>(function QuoteBox({ anchor, onQuote, onClose, onEngaged }, forwarded) {
  const [value, setValue] = useState('')
  const valueRef = useRef('')
  const boxRef = useRef<HTMLDivElement | null>(null)
  const fieldRef = useRef<HTMLTextAreaElement | null>(null)
  const engaged = useRef(false)
  // One answer: a save that takes the box down is not followed by the press that it counted as.
  const done = useRef(false)

  const write = (next: string) => {
    valueRef.current = next
    setValue(next)
  }
  const engage = () => {
    if (engaged.current) return
    engaged.current = true
    onEngaged()
  }
  const close = () => {
    if (done.current) return
    done.current = true
    onClose()
  }
  const quote = (send = false) => {
    if (done.current) return
    done.current = true
    const settle = (quoted: boolean) => void (done.current = quoted)
    const quoted = onQuote(valueRef.current.trim(), send)
    if (typeof quoted === 'boolean') settle(quoted)
    else void quoted.then(settle, () => settle(false))
  }
  const leave = () => (valueRef.current.trim() ? quote() : close())
  const dismiss = () => void (valueRef.current.trim() || close())
  const type = (text: string) => {
    engage()
    write(valueRef.current + text)
    fieldRef.current?.focus({ preventScroll: true })
  }
  const contains = (target: EventTarget | null) =>
    target !== null && 'nodeType' in target && boxRef.current?.contains(target as Node) === true
  const latest = useRef({ type, quote, leave, dismiss, close, contains })
  useLayoutEffect(() => {
    latest.current = { type, quote, leave, dismiss, close, contains }
  })
  useImperativeHandle(
    forwarded,
    () => ({
      type: (text) => latest.current.type(text),
      quote: () => latest.current.quote(),
      leave: () => latest.current.leave(),
      dismiss: () => latest.current.dismiss(),
      contains: (node) => latest.current.contains(node),
    }),
    [],
  )

  // The caret stands after a character that was typed before the field had the keyboard.
  useLayoutEffect(() => {
    const field = fieldRef.current
    if (field && document.activeElement !== field) field.setSelectionRange(value.length, value.length)
  }, [value])

  useEffect(() => {
    const mac = window.api?.platform === 'darwin'
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || latest.current.contains(event.target)) return
      const key = quoteKeyOf(event, event.target instanceof Element ? event.target : null, mac)
      if (!key) return
      event.preventDefault()
      event.stopPropagation()
      if (key === 'close') latest.current.close()
      else if (key === 'quote') latest.current.quote()
      else latest.current.type(key.text)
    }
    const onPointerDown = (event: PointerEvent) => {
      // A right-click is for the words, and leaves the box where it is.
      if (event.button === 2 || (mac && event.ctrlKey) || latest.current.contains(event.target)) return
      latest.current.leave()
    }
    // The reader has moved on. Something that is written stays until it is saved.
    const onScrolledOn = (event: Event) => {
      if (!latest.current.contains(event.target)) latest.current.dismiss()
    }
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('wheel', onScrolledOn, { capture: true, passive: true })
    document.addEventListener('touchmove', onScrolledOn, { capture: true, passive: true })
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('wheel', onScrolledOn, true)
      document.removeEventListener('touchmove', onScrolledOn, true)
    }
  }, [])

  // Under the words where there is room, and never on them.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const { width, height } = box.getBoundingClientRect()
    const place = placeQuoteToolbar(
      anchor,
      { width, height },
      { width: window.innerWidth, height: window.innerHeight },
      'below',
    )
    box.style.left = `${place.left}px`
    box.style.top = `${place.top}px`
  }, [anchor, value])

  const onFieldKey = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeKey(event)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      leave()
      return
    }
    if (event.key !== 'Enter' || event.shiftKey || event.altKey) return
    event.preventDefault()
    quote(event.metaKey || event.ctrlKey)
  }

  const label = copy.panels.agentChat.quoteSelection.commentOnSelection
  return createPortal(
    <div
      ref={boxRef}
      role="dialog"
      aria-label={label}
      data-quote-box=""
      className={`fixed z-[var(--z-popover)] ${OVERLAY_SURFACE_CLASS}`}
      style={{ left: anchor.left, top: anchor.bottom }}
      onPointerDown={engage}
      // A portal's events also go up React's tree, to the message that the words are in.
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <QuoteCommentField
        fieldRef={fieldRef}
        label={label}
        value={value}
        onChange={write}
        onFocus={engage}
        onKeyDown={onFieldKey}
        onSave={() => quote()}
      />
    </div>,
    document.body,
  )
})

/** Words that a quote can carry: a selection that is too long gets no box. */
export type WordsToQuote = Exclude<SelectionQuote, { kind: 'too-long' }>

type Offered = QuotableSelection & { quote: WordsToQuote; range: Range }

/**
 * The box under a selection in the transcript. It opens once the selection
 * settles, after the pointer is released or as a keyboard selection changes,
 * and never while a drag is still extending it. The transcript following a
 * streaming reply carries it along with the words. The words are read as it
 * opens, because the selection ends when the keyboard goes into the box; from
 * then on they are marked as a quote's are.
 */
export const QuoteSelectionBox = memo(function QuoteSelectionBox({
  rootRef,
  boxRef,
  enabled,
  onQuote,
}: {
  rootRef: RefObject<HTMLElement | null>
  /** The box while one is open. */
  boxRef: RefObject<QuoteBoxHandle | null>
  enabled: boolean
  onQuote: (quote: WordsToQuote, comment: string, send: boolean) => boolean
}): JSX.Element | null {
  const [offered, setOffered] = useState<Offered | null>(null)
  const engagedRef = useRef(false)
  const draggingRef = useRef(false)
  const [painter] = useState(() => ({}))

  useEffect(() => {
    if (!enabled) {
      // The chat went out of view: what was written goes into its draft.
      boxRef.current?.leave()
      return
    }
    let frame = 0
    const read = () => {
      frame = 0
      if (engagedRef.current) return
      const root = rootRef.current
      const selection = document.getSelection()
      const next = root && !draggingRef.current ? readQuotableSelection(root, selection) : null
      setOffered((current) => {
        if (!root || !selection || !next) return null
        if (current?.text === next.text) return { ...current, anchor: next.anchor }
        const quote = quoteForSelection(root, selection)
        if (!quote || quote.kind === 'too-long') return null
        const range = selection.getRangeAt(0).cloneRange()
        const last = selection.getRangeAt(selection.rangeCount - 1)
        range.setEnd(last.endContainer, last.endOffset)
        return { ...next, quote, range }
      })
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    // A press on a button is an action, not the end of a selection. Chromium
    // keeps the selection through it, so reading it again on the release put
    // the box back beside the words, under whatever the button opened.
    let pressedControl = false
    const onPointerDown = (event: PointerEvent) => {
      if (event.button === 2 || boxRef.current?.contains(event.target)) return
      draggingRef.current = true
      pressedControl = Boolean((event.target as Element | null)?.closest?.('button, [role="button"]'))
    }
    const onPointerUp = (event: PointerEvent) => {
      if (event.button === 2 || !draggingRef.current) return
      draggingRef.current = false
      if (pressedControl) {
        pressedControl = false
        return
      }
      schedule()
    }
    const onPointerCancel = () => (draggingRef.current = false)
    // A selection that changed somewhere else, such as a caret moving in a text
    // field or a selection in another pane, is not this transcript's to read.
    const onSelectionChange = () => {
      if (draggingRef.current || engagedRef.current) return
      const anchor = document.getSelection()?.anchorNode
      if (anchor && !rootRef.current?.contains(anchor) && !boxRef.current) return
      schedule()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerCancel, true)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerCancel, true)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [enabled, rootRef, boxRef])

  // The box is placed in window coordinates, so a scroll under it is read again
  // on the next frame. Only while it is showing: every scroll anywhere in the
  // window would otherwise wake every mounted chat.
  const showing = offered !== null
  useEffect(() => {
    if (!showing) return
    let scrollFrame = 0
    const follow = () => {
      scrollFrame = 0
      const root = rootRef.current
      setOffered((previous) => {
        if (!previous) return null
        if (engagedRef.current) {
          // Its row may have been drawn again, or taken out: the box then stays where it was.
          const anchor = previous.range.collapsed ? null : anchorOfRange(previous.range)
          return anchor ? { ...previous, anchor } : previous
        }
        const next = root && !draggingRef.current ? readQuotableSelection(root, document.getSelection()) : null
        const moved = selectionAfterScroll(previous, next, window.innerHeight)
        return moved && moved !== previous ? { ...previous, anchor: moved.anchor } : moved && previous
      })
    }
    const onScroll = (event: Event) => {
      if (!scrollFrame && !boxRef.current?.contains(event.target)) scrollFrame = requestAnimationFrame(follow)
    }
    document.addEventListener('scroll', onScroll, true)
    return () => {
      if (scrollFrame) cancelAnimationFrame(scrollFrame)
      document.removeEventListener('scroll', onScroll, true)
      engagedRef.current = false
      paintQuotes(painter, { draft: [], sent: [], flash: [] })
    }
  }, [showing, rootRef, boxRef, painter])

  if (!offered) return null
  const close = () => setOffered(null)
  return (
    <QuoteBox
      ref={boxRef}
      anchor={offered.anchor}
      onEngaged={() => {
        engagedRef.current = true
        paintQuotes(painter, { draft: [offered.range], sent: [], flash: [] })
      }}
      onClose={close}
      onQuote={(comment, send) => {
        if (!onQuote(offered.quote, comment, send)) return false
        if (!engagedRef.current) document.getSelection()?.removeAllRanges()
        close()
        return true
      }}
    />
  )
})
