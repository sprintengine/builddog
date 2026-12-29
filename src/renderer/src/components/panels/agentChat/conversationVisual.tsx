import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { appearanceKey, subscribeAppearance } from '../../../lib/diagram/mermaidDiagram'
import { cachedVisual, drawVisual, readVisualTheme, type VisualResult } from '../../../lib/visual/visualDocument'
import { buildScriptedVisualDocument, hasVisualScript } from '../../../../../shared/sealed-visual-document'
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

/**
 * What a reply's ```visual block draws in place of its source — a chart, a
 * table, an annotated drawing an agent wrote as static HTML and SVG — as a
 * diagram block does (`conversationDiagram.tsx`): nothing while the message
 * streams, since half a document draws as half a chart and would flicker
 * token by token, then the visual in a frame once the block is complete. One
 * refused (too large, or nothing left once sanitized) keeps its source with a
 * note saying why; one whose sanitizer did not load says so, with a Retry.
 *
 * Built for the window's current appearance, since its colours come from the
 * window's tokens; after a switch the previous frame stays up until the new
 * document is ready.
 *
 * A block that carries a `<script>` runs it, in a sealed frame instead
 * (`SealedVisualFrame`): built once, with the theme of its first draw, and
 * told of a later switch by message so that it keeps its state. One without
 * a script takes the static road above, unchanged.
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
  const visual = isVisualLanguage(language)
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
  // The visual as it sits in the chat, measured when the viewer opens so that
  // the viewer lays it out at the same width.
  const hostRef = useRef<HTMLDivElement | null>(null)
  const measureWidth = useCallback(() => hostRef.current?.clientWidth ?? null, [])
  const drawnVisual = (frame: ReactNode, open: ReactNode) => ({
    drawing: (
      <div ref={hostRef} className="w-full min-w-0">
        {frame}
      </div>
    ),
    actions: open,
  })
  if (sealed) {
    if ('error' in sealed) return { note: copy.panels.agentChat.conversationVisual.shownAsSource(sealed.error) }
    return drawnVisual(
      <SealedVisualFrame html={sealed.html} title={sealed.title} appearance={appearance} />,
      <OpenVisualButton
        title={sealed.title}
        source={code}
        heightKey={sealed.html}
        measureWidth={measureWidth}
        frame={(onHeight, pickerRef) => (
          <SealedVisualFrame
            html={sealed.html}
            title={sealed.title}
            appearance={appearance}
            maxHeight={VISUAL_VIEWER_MAX_HEIGHT}
            onHeight={onHeight}
            pickerRef={pickerRef}
          />
        )}
      />,
    )
  }
  const result = cached ?? (drawn?.code === code ? drawn.result : undefined)
  // A visual on its way: the reply is still writing it, or it is being drawn.
  if (visual && !result) return { pending: true }
  if (!wanted || !result) return {}
  if ('error' in result) {
    const note = copy.panels.agentChat.conversationVisual.shownAsSource(result.error)
    return result.retry
      ? {
          note,
          noteAction: {
            label: copy.panels.agentChat.conversationVisual.retry,
            onClick: () => setAttempt((n) => n + 1),
          },
        }
      : { note }
  }
  return drawnVisual(
    <VisualFrame srcDoc={result.html} title={result.title} />,
    <OpenVisualButton
      title={result.title}
      source={code}
      heightKey={result.html}
      measureWidth={measureWidth}
      frame={(onHeight, pickerRef) => (
        <VisualFrame
          srcDoc={result.html}
          title={result.title}
          maxHeight={VISUAL_VIEWER_MAX_HEIGHT}
          onHeight={onHeight}
          pickerRef={pickerRef}
        />
      )}
    />,
  )
}
