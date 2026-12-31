import { useCallback, useRef, useState, type ReactNode } from 'react'
import { IconButton, Tooltip } from '../../ui'
import { EnlargeGlyph } from '../../ui/CodeBlockGlyphs'
import { rememberedVisualHeight } from '../../../lib/visual/visualHeights'
import type { VisualPicker, VisualPickerRef } from '../../../lib/visual/visualPicker'
import { DrawingViewer } from './diagramViewer'
import { turnOfElement, useVisualComments, type PickOnVisual } from './visualComments'
import { visualKey } from '../../../../../shared/chat-quotes'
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
 * Draws the visual's frame for the viewer: uncapped, reporting its height,
 * saying which element is at a point for a comment on it, and handing on a
 * right-click where one can be left.
 * A function rather than an element, so the viewer can hand in its own
 * listener, and so a visual redrawn for a new appearance reaches an open viewer.
 */
export type VisualViewerFrame = (
  onHeight: (height: number) => void,
  pickerRef: VisualPickerRef,
  onRightClick: ((at: { x: number; y: number }) => void) | undefined,
  onDoubleClick: ((at: { x: number; y: number }) => void) | undefined,
) => ReactNode

/** The header action that opens a drawn visual larger. */
export function OpenVisualButton({
  title,
  source,
  heightKey,
  measureWidth,
  frame,
}: {
  title: string
  /** The visual's source, which tells it from the chat's others when it is commented on. */
  source: string
  /** What the visual's height is remembered under (`visualHeights.ts`): its document or its address. */
  heightKey: string
  /** The width of the visual in the chat, read when the viewer opens. */
  measureWidth: () => number | null
  frame: VisualViewerFrame
}) {
  const [opened, setOpened] = useState<{ width: number; turnId: string | null } | null>(null)
  const close = useCallback(() => setOpened(null), [])
  const open = (from: Element) => {
    const measured = measureWidth()
    setOpened({ width: measured && measured > 0 ? measured : FALLBACK_WIDTH, turnId: turnOfElement(from) })
  }
  return (
    <>
      <Tooltip content={appCopy.panels.agentChat.visualViewer.openVisual}>
        <IconButton
          size="xs"
          tone="subtle"
          aria-label={appCopy.panels.agentChat.visualViewer.openVisual}
          data-visual-source={visualKey(source)}
          onClick={(event) => open(event.currentTarget)}
        >
          <EnlargeGlyph className="size-icon-xs" />
        </IconButton>
      </Tooltip>
      {opened ? (
        <VisualViewer
          title={title}
          source={source}
          turnId={opened.turnId}
          heightKey={heightKey}
          width={opened.width}
          frame={frame}
          onClose={close}
        />
      ) : null}
    </>
  )
}

export function VisualViewer({
  title,
  source,
  turnId,
  heightKey,
  width,
  frame,
  onClose,
}: {
  title: string
  source: string
  /** The reply that drew it, for a comment to go back to. */
  turnId: string | null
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
  const pickerRef = useRef<VisualPicker | null>(null)
  const pick: PickOnVisual = async (share) => {
    const laidOut = { width, height: height ?? RESERVED_HEIGHT }
    const found = await pickerRef.current?.(share.x * laidOut.width, share.y * laidOut.height)
    return found ? { pick: found, size: laidOut } : null
  }
  const comments = useVisualComments({ content: source, name: title, kind: 'drawing', turnId }, onClose, pick)
  return (
    <DrawingViewer title={title} size={size} actions={comments.actions} onClose={onClose}>
      {(scale) => (
        <div
          className="relative"
          style={{ width: width * scale, height: (height ?? RESERVED_HEIGHT) * scale }}
          data-visual-viewer=""
        >
          {/* Scaled as a whole: the frame inside keeps the width it was laid out at. */}
          <div style={{ width, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
            {frame(onHeight, pickerRef, comments.onRightClick, comments.onDoubleClick)}
          </div>
          {comments.layer}
        </div>
      )}
    </DrawingViewer>
  )
}
