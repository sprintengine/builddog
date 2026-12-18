import { useCallback, useState, type ReactNode } from 'react'
import { IconButton, Tooltip } from '../../ui'
import { EnlargeGlyph } from '../../ui/CodeBlockGlyphs'
import { rememberedVisualHeight } from '../../../lib/visual/visualHeights'
import { DrawingViewer } from './diagramViewer'
import { copy as appCopy } from '../../../../../shared/copy'

// A ```visual block is held to the chat's column, and a large one (a flow
// across a dozen boxes, a wide table) shrinks there until its labels cannot be
// read. The viewer opens it in the same dialog as a diagram (`DrawingViewer`),
// fitted to the window, with the same zoom.
//
// The visual is laid out at the width that it had in the chat and then scaled,
// rather than laid out again at the dialog's width. Its SVG is drawn at a fixed
// height with `width="100%"`, so a wider frame only adds empty space at its
// sides; scaling the layout that the person was already looking at makes the
// whole of it larger, text included.

/** Room for the whole of a long visual, which the chat caps and scrolls instead. */
export const VISUAL_VIEWER_MAX_HEIGHT = 8000

/** The width a visual is laid out at when the chat's could not be read. */
const FALLBACK_WIDTH = 720

/** What the viewer holds before the frame inside it has said how tall it is. */
const RESERVED_HEIGHT = 160

/**
 * Draws the visual's frame for the viewer: uncapped and reporting its height.
 * A function rather than an element, so the viewer can hand in its own
 * listener, and so a visual redrawn for a new appearance reaches an open viewer.
 */
export type VisualViewerFrame = (onHeight: (height: number) => void) => ReactNode

/** The header action that opens a drawn visual larger. */
export function OpenVisualButton({
  title,
  heightKey,
  measureWidth,
  frame,
}: {
  title: string
  /** What the visual's height is remembered under (`visualHeights.ts`): its document or its address. */
  heightKey: string
  /** The width of the visual in the chat, read when the viewer opens. */
  measureWidth: () => number | null
  frame: VisualViewerFrame
}) {
  const [width, setWidth] = useState<number | null>(null)
  const close = useCallback(() => setWidth(null), [])
  const open = () => {
    const measured = measureWidth()
    setWidth(measured && measured > 0 ? measured : FALLBACK_WIDTH)
  }
  return (
    <>
      <Tooltip content={appCopy.panels.agentChat.visualViewer.openVisual}>
        <IconButton
          size="xs"
          tone="subtle"
          aria-label={appCopy.panels.agentChat.visualViewer.openVisual}
          onClick={open}
        >
          <EnlargeGlyph className="size-icon-xs" />
        </IconButton>
      </Tooltip>
      {width !== null ? (
        <VisualViewer title={title} heightKey={heightKey} width={width} frame={frame} onClose={close} />
      ) : null}
    </>
  )
}

export function VisualViewer({
  title,
  heightKey,
  width,
  frame,
  onClose,
}: {
  title: string
  heightKey: string
  width: number
  frame: VisualViewerFrame
  onClose: () => void
}) {
  // The chat's frame has already measured it at this width, so the first fit
  // is usually the right one and the dialog does not jump when the frame loads.
  const [height, setHeight] = useState<number | null>(() => rememberedVisualHeight(heightKey))
  const onHeight = useCallback(
    (next: number) => setHeight((current) => (current !== null && Math.abs(current - next) <= 1 ? current : next)),
    [],
  )
  const size = height !== null ? { width, height } : null
  return (
    <DrawingViewer title={title} size={size} onClose={onClose}>
      {(scale) => (
        <div style={{ width: width * scale, height: (height ?? RESERVED_HEIGHT) * scale }} data-visual-viewer="">
          {/* Scaled as a whole: the frame inside keeps the width it was laid out at. */}
          <div style={{ width, transform: `scale(${scale})`, transformOrigin: '0 0' }}>{frame(onHeight)}</div>
        </div>
      )}
    </DrawingViewer>
  )
}
