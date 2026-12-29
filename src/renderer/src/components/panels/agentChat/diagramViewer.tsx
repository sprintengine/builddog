import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { scopeDiagramIds } from '../../../lib/diagram/mermaidDiagram'
import { CloseIconButton, GhostButton, IconButton, Tooltip, TruncatedText } from '../../ui'
import { Modal } from '../../ui/Modal'
import { EnlargeGlyph, ZoomInGlyph, ZoomOutGlyph } from '../../ui/CodeBlockGlyphs'
import {
  DIAGRAM_ZOOM_STEPS,
  diagramSize,
  diagramZoomKey,
  diagramZoomLabel,
  fitDiagramZoom,
  zoomDiagramIn,
  zoomDiagramOut,
  type DiagramSize,
} from './diagramViewerModel'
import { turnOfElement, useVisualComments, type PickOnVisual } from './visualComments'
import { visualKey } from '../../../../../shared/chat-quotes'
import { describeVisualElement, meantElement } from '../../../lib/visual/visualPicker'
import { copy as appCopy } from '../../../../../shared/copy'

// A diagram drawn in a reply is held to the chat's column, and a large one —
// a sequence across eight services, a flowchart with thirty boxes — shrinks
// there until its labels cannot be read. The viewer opens the same drawing in
// a dialog as large as the window allows, fitted to it, with zoom buttons and
// the keys a person expects (+, - and 0) for a closer look and the dialog's
// own scrolling to move around at that size.
//
// Nothing is drawn again: the viewer takes the SVG the block already holds,
// already sanitized on its way out of the renderer, so opening it costs one
// copy of markup and no renderer run.

let viewerCopies = 0

// Room left around the drawing inside the scroll area, so a fitted diagram
// does not sit against the dialog's edges.
const FIT_INSET_PX = 48

// How far a pinch goes for one zoom step. The browser sends a pinch as many
// small wheel events, a doubling of the fingers' distance adding up to about
// 70, and a notch of a mouse wheel as one of 100 or so.
const PINCH_STEP = 25

/** The header action that opens a drawn diagram larger. */
export function OpenDiagramButton({ svg, source }: { svg: string; source: string }) {
  const [opened, setOpened] = useState<{ turnId: string | null } | null>(null)
  const close = useCallback(() => setOpened(null), [])
  return (
    <>
      <Tooltip content={appCopy.panels.agentChat.diagramViewer.openDiagram}>
        <IconButton
          size="xs"
          tone="subtle"
          aria-label={appCopy.panels.agentChat.diagramViewer.openDiagram}
          data-visual-source={visualKey(source)}
          onClick={(event) => setOpened({ turnId: turnOfElement(event.currentTarget) })}
        >
          <EnlargeGlyph className="size-icon-xs" />
        </IconButton>
      </Tooltip>
      {opened ? <DiagramViewer svg={svg} source={source} turnId={opened.turnId} onClose={close} /> : null}
    </>
  )
}

export function DiagramViewer({
  svg,
  source,
  turnId = null,
  onClose,
}: {
  svg: string
  /** What it was drawn from, which stays the same when it is drawn again in another theme. */
  source: string
  /** The reply that drew it, for a comment to go back to. */
  turnId?: string | null
  onClose: () => void
}) {
  // Ids of its own, as each copy in the transcript has: markers and gradients
  // are found by id, and two copies on one page must not answer for each other.
  const [scope] = useState(() => `diagram-view-${++viewerCopies}`)
  const markup = useMemo(() => scopeDiagramIds(svg, scope), [svg, scope])
  const size = useMemo(() => diagramSize(svg), [svg])
  const drawingRef = useRef<HTMLDivElement | null>(null)
  // The drawing is part of this page, under the layer that takes the clicks.
  const pick: PickOnVisual = async (_share, screen) => {
    const drawing = drawingRef.current
    const element = document
      .elementsFromPoint(screen.x, screen.y)
      .find((each) => each !== drawing && drawing?.contains(each))
    // The drawing itself is its bare ground.
    if (!drawing || !element || element.parentElement === drawing) return null
    const box = drawing.getBoundingClientRect()
    return {
      pick: describeVisualElement(meantElement(element, drawing), { x: box.left, y: box.top }, drawing),
      size: { width: box.width, height: box.height },
    }
  }
  const title = appCopy.panels.agentChat.diagramViewer.diagram
  const comments = useVisualComments({ content: source, name: title, kind: 'drawing', turnId }, onClose, pick)
  return (
    <DrawingViewer title={title} size={size} actions={comments.actions} onClose={onClose}>
      {(scale) => (
        <div className={size ? 'relative' : 'relative w-full'}>
          <div
            ref={drawingRef}
            className={
              size
                ? '[&_svg]:!h-full [&_svg]:!w-full [&_svg]:!max-w-none'
                : 'w-full [&_svg]:!h-auto [&_svg]:!w-full [&_svg]:!max-w-full'
            }
            style={size ? { width: size.width * scale, height: size.height * scale } : undefined}
            data-zoom={diagramZoomLabel(scale)}
            dangerouslySetInnerHTML={{ __html: markup }}
          />
          {comments.layer}
        </div>
      )}
    </DrawingViewer>
  )
}

/**
 * Ends an event's way up React's tree and leaves the browser's own event
 * alone. `stopPropagation` would end that one as well, and Escape, the zoom
 * keys and the press that closes a menu are all heard on the document.
 */
function endInReact(event: SyntheticEvent): void {
  event.isPropagationStopped = () => true
}

// What a person does in the viewer. The viewer is on the body, but in React's
// tree it is still inside the message or the row that opened it.
const SEALED = {
  onClick: endInReact,
  onDoubleClick: endInReact,
  onAuxClick: endInReact,
  onContextMenu: endInReact,
  onMouseDown: endInReact,
  onMouseUp: endInReact,
  onPointerDown: endInReact,
  onPointerUp: endInReact,
  onKeyDown: endInReact,
  onKeyUp: endInReact,
}

/**
 * The dialog that shows a drawing from a reply larger: a diagram here, a
 * ```visual block in `visualViewer.tsx`. It fits the drawing to the window,
 * and offers zoom buttons, the +, - and 0 keys and a trackpad pinch. The
 * caller draws the content at the scale it is handed. Without a size the
 * content takes the dialog's width, and zoom has nothing to scale.
 */
export function DrawingViewer({
  title,
  size,
  fitKey,
  actions,
  onClose,
  children,
}: {
  title: string
  size: DiagramSize | null
  /** Tells one drawing from the next where the dialog shows several: each opens fitted. */
  fitKey?: string
  /** Controls at the start of the zoom's own row. */
  actions?: ReactNode
  onClose: () => void
  children: (scale: number) => ReactNode
}) {
  const titleId = useId()
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const [box, setBox] = useState<DiagramSize | null>(null)
  // 'fit' follows the dialog's size; a number is the person's own choice and
  // stays put when the window changes.
  const [zoom, setZoom] = useState<number | 'fit'>('fit')

  useLayoutEffect(() => setZoom('fit'), [fitKey])

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const measure = () =>
      setBox({
        width: Math.max(0, scroller.clientWidth - FIT_INSET_PX),
        height: Math.max(0, scroller.clientHeight - FIT_INSET_PX),
      })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  const fitted = size && box ? fitDiagramZoom(size, box) : 1
  const scale = zoom === 'fit' ? fitted : zoom
  const step = useCallback(
    (direction: 'in' | 'out' | 'fit') => {
      if (direction === 'fit') return setZoom('fit')
      setZoom((current) => {
        const from = current === 'fit' ? fitted : current
        return direction === 'in' ? zoomDiagramIn(from) : zoomDiagramOut(from)
      })
    },
    [fitted],
  )

  // A pinch on a trackpad arrives as a wheel event with the control key held.
  // Listened for directly, not through React, because only a listener that is
  // not passive may keep the page from zooming instead.
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    let pinched = 0
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      pinched += event.deltaY
      if (Math.abs(pinched) < PINCH_STEP) return
      step(pinched < 0 ? 'in' : 'out')
      pinched = 0
    }
    scroller.addEventListener('wheel', onWheel, { passive: false })
    return () => scroller.removeEventListener('wheel', onWheel)
  }, [step])

  // The keys bare, without the platform modifier: ⌘+ and ⌘- belong to the
  // app's own zoom, which the menu takes before the page sees them. Typed into
  // a field they are text, so a field keeps them.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      // not-copy: A CSS selector that code matches elements against, which no person reads.
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"]'))
        return
      const direction = diagramZoomKey(event.key)
      if (!direction) return
      event.preventDefault()
      step(direction)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [step])

  const atMost = scale >= DIAGRAM_ZOOM_STEPS[DIAGRAM_ZOOM_STEPS.length - 1]
  const atLeast = scale <= DIAGRAM_ZOOM_STEPS[0]

  // Portalled to the body: the block sits inside the transcript's virtual
  // list, whose rows are positioned by transform, and a transformed ancestor
  // becomes the containing block of a fixed scrim — the dialog would open
  // inside the chat column, under the composer, instead of over the window.
  return createPortal(
    <div className="contents" {...SEALED}>
      <Modal open onClose={onClose} labelledBy={titleId} size="workbench" layout="panel">
        <div className="flex min-h-0 flex-1 flex-col">
          {/* One row: the title, what the viewer offers, and its ✕. */}
          <div
            className="flex items-center gap-1 px-6 pb-3 pt-4"
            role="toolbar"
            aria-label={appCopy.panels.agentChat.diagramViewer.zoom}
          >
            <TruncatedText
              as="h2"
              id={titleId}
              text={title}
              className="min-w-0 flex-1 text-title font-semibold tracking-tight text-[color:var(--text-strong)]"
            />
            {actions}
            <Tooltip content={appCopy.panels.agentChat.diagramViewer.zoomOut}>
              <IconButton
                size="sm"
                tone="subtle"
                aria-label={appCopy.panels.agentChat.diagramViewer.zoomOut2}
                disabled={!size || atLeast}
                onClick={() => step('out')}
              >
                <ZoomOutGlyph className="size-icon-sm" />
              </IconButton>
            </Tooltip>
            <Tooltip content={appCopy.panels.agentChat.diagramViewer.fitToWindow0}>
              <GhostButton
                size="sm"
                tone="subtle"
                pressed={zoom === 'fit'}
                disabled={!size}
                aria-label={appCopy.panels.agentChat.diagramViewer.zoomFitToWindow(diagramZoomLabel(scale))}
                className="min-w-14 justify-center tabular-nums"
                onClick={() => step('fit')}
              >
                {diagramZoomLabel(scale)}
              </GhostButton>
            </Tooltip>
            <Tooltip content={appCopy.panels.agentChat.diagramViewer.zoomIn}>
              <IconButton
                size="sm"
                tone="subtle"
                aria-label={appCopy.panels.agentChat.diagramViewer.zoomIn2}
                disabled={!size || atMost}
                onClick={() => step('in')}
              >
                <ZoomInGlyph className="size-icon-sm" />
              </IconButton>
            </Tooltip>
            <CloseIconButton size="md" aria-label={appCopy.ui.modal.close} onClick={onClose} className="ml-2" />
          </div>
          <div
            ref={scrollerRef}
            className="min-h-0 flex-1 overflow-auto border-t border-[color:var(--border-subtle)]"
            data-diagram-viewer=""
          >
            {/* `min-*-full` centres a drawing smaller than the area and lets a
              larger one scroll from its own top-left corner rather than
              overflowing past the start where scrolling cannot reach. */}
            <div className={`grid min-h-full min-w-full place-items-center p-6${size ? ' w-max' : ''}`}>
              {children(scale)}
            </div>
          </div>
        </div>
      </Modal>
    </div>,
    document.body,
  )
}
