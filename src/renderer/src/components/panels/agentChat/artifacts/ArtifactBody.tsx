import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'

import type {
  StudioArtifactContent,
  StudioArtifactFormat,
} from '../../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { describeVisualElement, pickInFrame, type VisualPicker } from '../../../../lib/visual/visualPicker'
import { InlineNotice } from '../../../ui/InlineNotice'
import { OutlineButton } from '../../../ui/Buttons'
import { Spinner } from '../../../ui/Spinner'
import { ConversationMarkdown } from '../conversationLinks'
import { DiagramSvg, useDrawnDiagram } from '../conversationDiagram'
import { useDrawnVisual, VisualsInDocumentContext, type VisualsInDocument } from '../conversationVisual'
import { VISUAL_VIEWER_MAX_HEIGHT } from '../visualViewer'
import type { PickOnVisual } from '../visualComments'
import { artifactPictureSrc } from './artifactKey'

// One version of an artifact, drawn by what it is: a page in the frame that a
// ```visual block has, a document as a reply's Markdown, a diagram as a
// ```mermaid block's drawing, a picture as itself. The card in the chat draws
// it small and still (`preview`); the open artifact draws the whole of it,
// says what is under a point, and has a layer over it for the comments.

const words = copy.panels.agentChat.artifacts

/** How much of an artifact its card shows. */
export const PREVIEW_HEIGHT = 260

type BodyProps = {
  title: string
  format: StudioArtifactFormat
  read: StudioArtifactContent
  /** Small, in the chat's card. */
  preview?: boolean
  /** Filled with what says which element is at a point. */
  pickRef?: RefObject<PickOnVisual | null>
  /** Told of a right-click in the frame of a page, or of a visual in a document, at a point of the window. */
  onRightClick?: (at: { x: number; y: number }) => void
  /** What stands over the drawing: the comments. */
  layer?: ReactNode
}

export function ArtifactBody(props: BodyProps) {
  switch (props.format) {
    case 'page':
      return <PageBody {...props} />
    case 'diagram':
      return <DiagramBody {...props} />
    case 'document':
      return <DocumentBody {...props} />
    case 'picture':
      return <PictureBody {...props} />
  }
}

export function ArtifactWait() {
  return (
    <div className="grid min-h-24 place-items-center" aria-busy="true">
      <Spinner label={words.opening} />
    </div>
  )
}

export function ArtifactFailed({ message, again }: { message: string; again?: () => void }) {
  return (
    <InlineNotice
      {...(again
        ? {
            action: (
              <OutlineButton size="sm" onClick={again}>
                {words.tryAgain}
              </OutlineButton>
            ),
          }
        : { noAction: 'nothing-helps' as const })}
      tone="warn"
      title={words.couldNotShow}
      hint={message}
      className="m-3"
    />
  )
}

function usePick(pickRef: BodyProps['pickRef'], pick: PickOnVisual | null) {
  useEffect(() => {
    if (!pickRef) return
    pickRef.current = pick
    return () => {
      pickRef.current = null
    }
  })
}

function PageBody({ read, preview, pickRef, onRightClick, layer }: BodyProps) {
  const drawn = useDrawnVisual(read.content, true)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const pickerRef = useRef<VisualPicker | null>(null)
  usePick(pickRef, async (share) => {
    const box = boxRef.current
    if (!box) return null
    const size = { width: box.clientWidth, height: box.clientHeight }
    const pick = await pickerRef.current?.(share.x * size.width, share.y * size.height)
    return pick ? { pick, size } : null
  })
  if (drawn.state === 'failed') return <ArtifactFailed message={drawn.error} again={drawn.retry} />
  if (drawn.state !== 'drawn') return <ArtifactWait />
  return (
    <div ref={boxRef} className="relative w-full">
      {drawn.frame(
        preview ? { maxHeight: PREVIEW_HEIGHT } : { maxHeight: VISUAL_VIEWER_MAX_HEIGHT, pickerRef, onRightClick },
      )}
      {layer}
    </div>
  )
}

/** Which element of a drawing that is part of this page is under a point, below the layer that takes the clicks. */
function usePickIn(pickRef: BodyProps['pickRef'], visuals?: VisualsInDocument['pickers']) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  usePick(pickRef, async (_share, screen) => {
    const root = boxRef.current
    const element = document.elementsFromPoint(screen.x, screen.y).find((each) => each !== root && root?.contains(each))
    if (!root || !element) return null
    const box = root.getBoundingClientRect()
    const size = { width: box.width, height: box.height }
    const visual = element.closest('[data-visual-block]')
    const picker = visual && visuals?.get(visual)
    if (picker) {
      const nth = [...root.querySelectorAll('[data-visual-block]')].indexOf(visual) + 1
      return { pick: await pickInFrame(element, nth, picker.current, screen, box), size }
    }
    return { pick: describeVisualElement(element, { x: box.left, y: box.top }, root), size }
  })
  return boxRef
}

function DiagramBody({ read, preview, pickRef, layer }: BodyProps) {
  const drawn = useDrawnDiagram(read.content, true)
  const boxRef = usePickIn(pickRef)
  if (drawn.state === 'failed')
    return <ArtifactFailed message={drawn.error.split('\n', 1)[0]!.trim()} again={drawn.retry} />
  if (drawn.state !== 'drawn') return <ArtifactWait />
  return (
    <div className="relative mx-auto w-fit max-w-full">
      <div
        ref={boxRef}
        className={
          preview ? '[&_svg]:!h-auto [&_svg]:max-h-60 [&_svg]:!max-w-full' : '[&_svg]:!h-auto [&_svg]:!max-w-full'
        }
      >
        <DiagramSvg svg={drawn.svg} />
      </div>
      {layer}
    </div>
  )
}

function DocumentBody({ read, preview, pickRef, onRightClick, layer }: BodyProps) {
  const [pickers] = useState<VisualsInDocument['pickers']>(() => new WeakMap())
  const boxRef = usePickIn(pickRef, pickers)
  const visuals = useMemo(() => (preview ? null : { onRightClick, pickers }), [preview, onRightClick, pickers])
  return (
    <div className={`relative mx-auto w-full text-left ${preview ? '' : 'max-w-3xl'}`}>
      <div ref={boxRef}>
        <VisualsInDocumentContext value={visuals}>
          <ConversationMarkdown text={read.content} size={preview ? 'compact' : 'reply'} />
        </VisualsInDocumentContext>
      </div>
      {layer}
    </div>
  )
}

function PictureBody({ title, read, preview, layer }: BodyProps) {
  return (
    <div className="relative mx-auto w-fit max-w-full">
      <img
        src={artifactPictureSrc(read)}
        alt={title}
        className={`block max-w-full object-contain ${preview ? 'max-h-60' : ''}`}
      />
      {layer}
    </div>
  )
}
