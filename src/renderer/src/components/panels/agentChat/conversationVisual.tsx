import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { appearanceKey, subscribeAppearance } from '../../../lib/diagram/mermaidDiagram'
import { cachedVisual, drawVisual, readVisualTheme, type VisualResult } from '../../../lib/visual/visualDocument'
import { buildScriptedVisualDocument, hasVisualScript } from '../../../../../shared/sealed-visual-document'
import type { VisualPicker, VisualPickerRef } from '../../../lib/visual/visualPicker'
import type { CodeBlockNoteAction } from '../../ui/CodeBlock'
import { SealedVisualFrame } from '../../ui/SealedVisualFrame'
import { VisualFrame } from '../../ui/VisualFrame'
import { OpenVisualButton, VISUAL_VIEWER_MAX_HEIGHT } from './visualViewer'
import { copy } from '../../../../../shared/copy'

// Its own tag rather than ```html or ```svg: those are routinely source code
// being shown, and drawing them would hide the code that was asked for.
const VISUAL_LANGUAGES = new Set(['visual', 'studio-visual'])

export function isVisualLanguage(language: string | undefined): boolean {
  return VISUAL_LANGUAGES.has((language ?? '').toLowerCase())
}

const subscribeNothing = () => () => undefined

export type DrawnVisual =
  | { state: 'none' }
  | { state: 'pending' }
  /** Refused, or its sanitizer did not load, which can be tried again. */
  | { state: 'failed'; error: string; retry?: () => void }
  | {
      state: 'drawn'
      title: string
      /** What its height is remembered under (`visualHeights.ts`). */
      heightKey: string
      frame: (props: VisualFrameProps) => ReactNode
    }

type VisualFrameProps = {
  maxHeight?: number
  onHeight?: (height: number) => void
  pickerRef?: VisualPickerRef
  onRightClick?: (at: { x: number; y: number }) => void
  /** Only a visual without a script of its own tells of these. */
  onDoubleClick?: (at: { x: number; y: number }) => void
}

/**
 * A visual's source as the frame that draws it, wherever that is: in a reply,
 * or as an artifact of the chat (`artifacts/ArtifactBody.tsx`).
 *
 * Built for the window's current appearance, since its colours come from the
 * window's tokens; after a switch the previous frame stays up until the new
 * document is ready.
 *
 * One that carries a `<script>` runs it, in a sealed frame instead
 * (`SealedVisualFrame`): built once, with the theme of its first draw, and
 * told of a later switch by message so that it keeps its state. One without
 * a script takes the static road above, unchanged.
 */
export function useDrawnVisual(code: string, visual: boolean, streaming?: boolean): DrawnVisual {
  const wanted = !streaming && visual
  const scripted = wanted && hasVisualScript(code)
  // Only a visual listens for the appearance: every block in a reply goes
  // through this hook too.
  const appearance = useSyncExternalStore(visual ? subscribeAppearance : subscribeNothing, appearanceKey, appearanceKey)
  // The theme is read when the source is built, not on every appearance: a
  // switch reaches a running visual by message.
  const sealed = useMemo(
    () => (scripted ? buildScriptedVisualDocument(code, readVisualTheme()) : null),
    [scripted, code],
  )
  const cached = wanted && !scripted ? cachedVisual(appearance, code) : undefined
  const [drawn, setDrawn] = useState<{ code: string; result: VisualResult } | null>(null)
  // Bumped by Retry: a failed load is never cached, so drawing again asks for
  // the sanitizer again.
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!wanted || scripted || cached) return
    let current = true
    void drawVisual(appearance, code).then((result) => {
      if (current) setDrawn({ code, result })
    })
    return () => {
      current = false
    }
  }, [wanted, scripted, cached, appearance, code, attempt])
  if (!visual) return { state: 'none' }
  if (sealed) {
    if ('error' in sealed) return { state: 'failed', error: sealed.error }
    return {
      state: 'drawn',
      title: sealed.title,
      heightKey: sealed.html,
      frame: ({ onDoubleClick: _its, ...props }) => (
        <SealedVisualFrame html={sealed.html} title={sealed.title} appearance={appearance} {...props} />
      ),
    }
  }
  const result = cached ?? (drawn?.code === code ? drawn.result : undefined)
  // On its way: the reply is still writing it, or it is being drawn.
  if (!wanted || !result) return { state: 'pending' }
  if ('error' in result)
    return {
      state: 'failed',
      error: result.error,
      ...(result.retry ? { retry: () => setAttempt((n) => n + 1) } : {}),
    }
  return {
    state: 'drawn',
    title: result.title,
    heightKey: result.html,
    frame: (props) => <VisualFrame srcDoc={result.html} title={result.title} {...props} />,
  }
}

/**
 * The open document that a ```visual block is part of, which can be commented
 * on (`artifacts/ArtifactBody.tsx`). A block anywhere else has none.
 */
export type VisualsInDocument = {
  /** Hears a right-click in a block's frame, at a point of the window. */
  onRightClick: VisualFrameProps['onRightClick']
  /** What says which part of a block is at a point of its frame, by the element that the frame is in. */
  pickers: WeakMap<Element, VisualPickerRef>
}
export const VisualsInDocumentContext = createContext<VisualsInDocument | null>(null)

/**
 * What a reply's ```visual block draws in place of its source — a chart, a
 * table, an annotated drawing an agent wrote as static HTML and SVG — as a
 * diagram block does (`conversationDiagram.tsx`): nothing while the message
 * streams, since half a document draws as half a chart and would flicker
 * token by token, then the visual in a frame once the block is complete. One
 * refused (too large, or nothing left once sanitized) keeps its source with a
 * note saying why; one whose sanitizer did not load says so, with a Retry.
 *
 * Until the visual is drawn the block is `pending`, and it shows a placeholder
 * rather than its HTML arriving line by line. A drawn visual also gets an
 * Open visual action, which shows it larger (`visualViewer.tsx`).
 */
export function useVisualDrawing(
  code: string,
  language: string | undefined,
  streaming: boolean | undefined,
): {
  drawing?: ReactNode
  actions?: ReactNode
  pending?: boolean
  note?: string
  noteAction?: CodeBlockNoteAction
} {
  const drawn = useDrawnVisual(code, isVisualLanguage(language), streaming)
  const inDocument = useContext(VisualsInDocumentContext)
  const pickerRef = useRef<VisualPicker | null>(null)
  // The visual as it sits in the chat, measured when the viewer opens so that
  // the viewer lays it out at the same width.
  const hostRef = useRef<HTMLDivElement | null>(null)
  const measureWidth = useCallback(() => hostRef.current?.clientWidth ?? null, [])
  useEffect(() => {
    if (hostRef.current) inDocument?.pickers.set(hostRef.current, pickerRef)
  })
  if (drawn.state === 'none') return {}
  if (drawn.state === 'pending') return { pending: true }
  const words = copy.panels.agentChat.conversationVisual
  if (drawn.state === 'failed')
    return {
      note: words.shownAsSource(drawn.error),
      ...(drawn.retry ? { noteAction: { label: words.retry, onClick: drawn.retry } } : {}),
    }
  return {
    drawing: (
      <div ref={hostRef} className="w-full min-w-0" data-visual-block="">
        {drawn.frame(inDocument ? { onRightClick: inDocument.onRightClick, pickerRef } : {})}
      </div>
    ),
    actions: (
      <OpenVisualButton
        title={drawn.title}
        source={code}
        heightKey={drawn.heightKey}
        measureWidth={measureWidth}
        frame={(onHeight, pickerRef, onRightClick, onDoubleClick) =>
          drawn.frame({ maxHeight: VISUAL_VIEWER_MAX_HEIGHT, onHeight, pickerRef, onRightClick, onDoubleClick })
        }
      />
    ),
  }
}
