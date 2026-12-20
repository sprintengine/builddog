import type * as Monaco from 'monaco-editor'
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import { useMonacoBaseTheme } from '../../hooks/useAppTheme'
import { remeasureMonacoFontsOnLoad, useCodeFontFamily } from '../../utils/fonts'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import { MonacoEditor } from '../editor/MonacoEditor'
import {
  blockEdges,
  blocksFromLineChanges,
  type DiffSide,
  type LineMeasure,
  type RibbonBlock,
  scrollAnchors,
  sideDecorations,
  syncScroll,
  unchangedLineAnchors,
  visibleGaps,
  visibleRibbons,
} from './ribbonDiffModel'

// The side-by-side diff in which each side keeps its own lines. Two plain,
// read-only Monaco editors sit either side of a narrow gutter, and a ribbon in
// the gutter joins each change on the left to the same change on the right
// (ribbonDiffModel.ts has the geometry). The unified view stays Monaco's own
// inline diff editor.
//
// The diff itself is Monaco's. A diff editor that is never put on the page
// holds the same two models as the visible editors, so Monaco's worker
// computes the line changes and the changed words exactly as it does for the
// diff editor that the viewer has used so far, with the same options. Its own
// decorations are tied to its own hidden editors and never reach these two.
//
// Folding unchanged lines is not here. Monaco's diff editor hides lines
// through a method of the code editor that is not part of its public API, and
// a plain editor offers no other way to take lines out of view.

type CodeEditor = Monaco.editor.IStandaloneCodeEditor

/**
 * What the viewer holds once the editor has mounted. Its methods have the
 * names and the shapes of Monaco's diff editor where they mean the same thing,
 * so that the viewer's stepper, its change count and its keybindings read it
 * the way that they read the diff editor.
 */
export type RibbonDiffEditorHandle = {
  getOriginalEditor(): CodeEditor
  getModifiedEditor(): CodeEditor
  /** Monaco's line changes, with their character changes, or null before the first diff. */
  getLineChanges(): Monaco.editor.ILineChange[] | null
  /** The same changes as blocks, the form that the ribbons are drawn from. */
  getBlocks(): readonly RibbonBlock[]
  /** Fires after each new diff has been drawn. */
  onDidUpdateDiff(listener: () => void): Monaco.IDisposable
  /** Takes the live part of the diff editor's options, as `diffToolbarModel` builds them. */
  updateOptions(options: Monaco.editor.IDiffEditorOptions): void
  onDidDispose(listener: () => void): Monaco.IDisposable
}

export type RibbonDiffEditorProps = {
  original: string
  modified: string
  language?: string
  /** Defaults to the app's own Monaco theme. */
  theme?: 'vs' | 'vs-dark'
  /** The options that the viewer builds for Monaco's diff editor (`diffEditorOptions`). */
  options?: Monaco.editor.IStandaloneDiffEditorConstructionOptions
  onMount?: (editor: RibbonDiffEditorHandle, monaco: typeof Monaco) => void
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T
}

/**
 * The options for one side's editor, taken from the diff editor's. A key that
 * the diff options leave out is left out here too, so that a partial update
 * changes only what it names.
 */
function sideOptions(
  options: Monaco.editor.IDiffEditorOptions,
  side: DiffSide,
): Monaco.editor.IStandaloneEditorConstructionOptions {
  const original = side === 'original'
  return defined({
    readOnly: true,
    domReadOnly: true,
    automaticLayout: true,
    minimap: { enabled: false },
    // A fold on one side would move its lines away from the other's.
    folding: false,
    fontSize: options.fontSize,
    fontFamily: options.fontFamily,
    wordWrap: options.wordWrap,
    scrollBeyondLastLine: options.scrollBeyondLastLine,
    contextmenu: options.contextmenu,
    // The hunk boxes hang in the modified side's glyph margin, as they do in
    // the diff editor. The original side needs none.
    glyphMargin: original ? false : options.glyphMargin,
    // The original side scrolls with the modified one, so its scroll bar and
    // its overview ruler would only sit between its text and the ribbons.
    overviewRulerLanes: original ? 0 : undefined,
    hideCursorInOverviewRuler: original ? true : undefined,
    scrollbar: original ? { vertical: 'hidden' as const, verticalScrollbarSize: 0 } : undefined,
  })
}

function engineOptions(options: Monaco.editor.IDiffEditorOptions): Monaco.editor.IDiffEditorOptions {
  return defined({
    ignoreTrimWhitespace: options.ignoreTrimWhitespace,
    maxComputationTime: options.maxComputationTime,
    diffAlgorithm: options.diffAlgorithm,
  })
}

function measureOf(editor: CodeEditor): LineMeasure {
  return {
    top: (line) => editor.getTopForLineNumber(line),
    bottom: (line) => editor.getBottomForLineNumber(line),
  }
}

function lastLine(editor: CodeEditor): number {
  return editor.getModel()?.getLineCount() ?? 1
}

function wraps(editor: CodeEditor): boolean {
  const wordWrap = editor.getRawOptions().wordWrap
  return wordWrap !== undefined && wordWrap !== 'off'
}

/** Puts one 2px line in `layer` for each gap, at the gap's own offset. */
function placeGaps(layer: HTMLElement | null, gaps: readonly { kind: string; y: number }[]): void {
  if (!layer) return
  while (layer.childNodes.length > gaps.length) layer.lastChild?.remove()
  while (layer.childNodes.length < gaps.length) layer.appendChild(document.createElement('div'))
  gaps.forEach((gap, index) => {
    const line = layer.childNodes[index] as HTMLElement
    line.className = `ribbon-diff-gap ribbon-diff-gap-${gap.kind}`
    line.style.top = `${gap.y}px`
  })
}

const SVG_NS = 'http://www.w3.org/2000/svg'

const EMPTY_OPTIONS: Monaco.editor.IStandaloneDiffEditorConstructionOptions = {}

export function RibbonDiffEditor({
  original,
  modified,
  language,
  theme,
  options = EMPTY_OPTIONS,
  onMount,
}: RibbonDiffEditorProps): React.JSX.Element {
  const baseTheme = useMonacoBaseTheme()
  const codeFontFamily = useCodeFontFamily()
  const [editors, setEditors] = useState<{ original?: CodeEditor; modified?: CodeEditor; monaco?: typeof Monaco }>({})
  const gutterRef = useRef<SVGSVGElement | null>(null)
  const ribbonLayerRef = useRef<SVGGElement | null>(null)
  const originalGapsRef = useRef<HTMLDivElement | null>(null)
  const modifiedGapsRef = useRef<HTMLDivElement | null>(null)
  const engineRef = useRef<{ updateOptions(options: Monaco.editor.IDiffEditorOptions): void } | null>(null)
  const onMountRef = useRef(onMount)
  onMountRef.current = onMount
  const gradientId = `ribbon-diff-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const withFont = useMemo(
    () => ({ ...options, fontFamily: options.fontFamily ?? codeFontFamily }),
    [options, codeFontFamily],
  )
  const originalOptions = useMemo(() => sideOptions(withFont, 'original'), [withFont])
  const modifiedOptions = useMemo(() => sideOptions(withFont, 'modified'), [withFont])

  const mountSide = useCallback(
    (side: DiffSide) => (editor: CodeEditor, monaco: typeof Monaco) => {
      remeasureMonacoFontsOnLoad(editor, monaco)
      // The wrapper keeps the model (see `keepCurrentModel` below), because
      // the hidden diff editor still holds it when this editor goes. It is
      // released once the diff editor has let go of it.
      const model = editor.getModel()
      editor.onDidDispose(() => window.setTimeout(() => model?.dispose(), 0))
      setEditors((current) => ({ ...current, [side]: editor, monaco }))
    },
    [],
  )
  const mountOriginal = useMemo(() => mountSide('original'), [mountSide])
  const mountModified = useMemo(() => mountSide('modified'), [mountSide])

  // Everything that needs both editors: the diff, the decorations, the
  // ribbons and the scroll sync, set up once and torn down together.
  useEffect(() => {
    const left = editors.original
    const right = editors.modified
    const monaco = editors.monaco
    const leftModel = left?.getModel()
    const rightModel = right?.getModel()
    if (!left || !right || !monaco || !leftModel || !rightModel) return

    const engine = monaco.editor.createDiffEditor(document.createElement('div'), {
      readOnly: true,
      automaticLayout: false,
      renderOverviewRuler: false,
      ...engineOptions(withFont),
    })
    engine.setModel({ original: leftModel, modified: rightModel })
    engineRef.current = engine

    let blocks: RibbonBlock[] = []
    let anchors = scrollAnchors([], { original: 0, modified: 0 })
    let edges = blockEdges([], measureOf(left), measureOf(right))
    const ribbonLayer = ribbonLayerRef.current
    const originalGaps = originalGapsRef.current
    const modifiedGaps = modifiedGapsRef.current
    const leftDecorations = left.createDecorationsCollection()
    const rightDecorations = right.createDecorationsCollection()

    const measure = (): void => {
      edges = blockEdges(blocks, measureOf(left), measureOf(right))
      // With word wrap on, the two panes wrap an unchanged line to different
      // heights, so every unchanged line is anchored as well.
      const lines =
        wraps(left) || wraps(right)
          ? unchangedLineAnchors(blocks, lastLine(left), measureOf(left), measureOf(right))
          : []
      anchors = scrollAnchors(
        edges,
        {
          original: left.getBottomForLineNumber(lastLine(left)),
          modified: right.getBottomForLineNumber(lastLine(right)),
        },
        lines,
      )
    }

    // Drawn straight into the DOM from the scroll event, so the ribbons move
    // in the same frame as the text that Monaco moves.
    const draw = (): void => {
      const gutter = gutterRef.current
      const layer = ribbonLayerRef.current
      if (!gutter || !layer) return
      const scroll = { original: left.getScrollTop(), modified: right.getScrollTop() }
      const ribbons = visibleRibbons(blocks, edges, scroll, gutter.clientWidth, gutter.clientHeight)
      const gaps = visibleGaps(blocks, edges, scroll, gutter.clientHeight)
      placeGaps(
        originalGaps,
        gaps.filter((gap) => gap.side === 'original'),
      )
      placeGaps(
        modifiedGaps,
        gaps.filter((gap) => gap.side === 'modified'),
      )
      while (layer.childNodes.length > ribbons.length) layer.lastChild?.remove()
      while (layer.childNodes.length < ribbons.length) layer.appendChild(document.createElementNS(SVG_NS, 'path'))
      ribbons.forEach((ribbon, index) => {
        const path = layer.childNodes[index] as SVGPathElement
        path.setAttribute('d', ribbon.d)
        path.setAttribute('class', `ribbon-diff-ribbon ribbon-diff-ribbon-${ribbon.kind}`)
        if (ribbon.kind === 'changed') {
          path.setAttribute('fill', `url(#${gradientId}-fill)`)
          path.setAttribute('stroke', `url(#${gradientId}-stroke)`)
        } else {
          path.removeAttribute('fill')
          path.removeAttribute('stroke')
        }
      })
    }

    const sync = syncScroll({ original: left, modified: right }, () => anchors, draw)

    const updateListeners = new Set<() => void>()
    const disposeListeners = new Set<() => void>()
    const toDecorations = (side: DiffSide): Monaco.editor.IModelDeltaDecoration[] =>
      sideDecorations(blocks, side).map((decoration) => ({
        range: new monaco.Range(
          decoration.range.startLine,
          decoration.range.startColumn,
          decoration.range.endLine,
          decoration.range.endColumn,
        ),
        options: decoration.wholeLine
          ? { isWholeLine: true, className: decoration.className, marginClassName: decoration.className }
          : { inlineClassName: decoration.className },
      }))

    const subscriptions: Monaco.IDisposable[] = [
      engine.onDidUpdateDiff(() => {
        blocks = blocksFromLineChanges(engine.getLineChanges() ?? [])
        leftDecorations.set(toDecorations('original'))
        rightDecorations.set(toDecorations('modified'))
        measure()
        sync.resync()
        for (const listener of [...updateListeners]) listener()
      }),
    ]
    // A change of width, font or wrapping moves the lines, and with them the
    // ribbons and the points that scrolling keeps level.
    for (const editor of [left, right]) {
      subscriptions.push(
        editor.onDidContentSizeChange((event) => {
          if (!event.contentHeightChanged) return
          measure()
          sync.resync()
        }),
        editor.onDidLayoutChange(() => {
          measure()
          draw()
        }),
      )
    }

    const handle: RibbonDiffEditorHandle = {
      getOriginalEditor: () => left,
      getModifiedEditor: () => right,
      getLineChanges: () => engine.getLineChanges(),
      getBlocks: () => blocks,
      onDidUpdateDiff(listener) {
        updateListeners.add(listener)
        return { dispose: () => updateListeners.delete(listener) }
      },
      updateOptions(next) {
        left.updateOptions(sideOptions(next, 'original'))
        right.updateOptions(sideOptions(next, 'modified'))
        engine.updateOptions(engineOptions(next))
      },
      onDidDispose(listener) {
        disposeListeners.add(listener)
        return { dispose: () => disposeListeners.delete(listener) }
      },
    }
    onMountRef.current?.(handle, monaco)

    return () => {
      for (const listener of [...disposeListeners]) listener()
      for (const subscription of subscriptions) subscription.dispose()
      sync.dispose()
      leftDecorations.clear()
      rightDecorations.clear()
      // Let go of the models before the visible editors release them.
      engine.setModel(null)
      engine.dispose()
      engineRef.current = null
      ribbonLayer?.replaceChildren()
      originalGaps?.replaceChildren()
      modifiedGaps?.replaceChildren()
    }
    // `withFont` is read for the first diff only; later changes reach the
    // engine through the effect below, without a new engine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editors.original, editors.modified, editors.monaco, gradientId])

  useEffect(() => {
    engineRef.current?.updateOptions(engineOptions(withFont))
  }, [withFont])

  const editorTheme = theme ?? baseTheme
  return (
    <div className="ribbon-diff">
      <div className="ribbon-diff-side">
        <MonacoEditor
          height="100%"
          beforeMount={configureMonacoLanguages}
          theme={editorTheme}
          value={original}
          language={language}
          options={originalOptions}
          keepCurrentModel
          onMount={mountOriginal}
        />
        <div ref={originalGapsRef} className="ribbon-diff-gaps" aria-hidden="true" />
      </div>
      <svg ref={gutterRef} className="ribbon-diff-gutter" aria-hidden="true">
        <defs>
          <linearGradient id={`${gradientId}-fill`}>
            <stop offset="0" className="ribbon-diff-stop-removed-soft" />
            <stop offset="1" className="ribbon-diff-stop-added-soft" />
          </linearGradient>
          <linearGradient id={`${gradientId}-stroke`}>
            <stop offset="0" className="ribbon-diff-stop-removed" />
            <stop offset="1" className="ribbon-diff-stop-added" />
          </linearGradient>
        </defs>
        <g ref={ribbonLayerRef} />
      </svg>
      <div className="ribbon-diff-side">
        <MonacoEditor
          height="100%"
          beforeMount={configureMonacoLanguages}
          theme={editorTheme}
          value={modified}
          language={language}
          options={modifiedOptions}
          keepCurrentModel
          onMount={mountModified}
        />
        <div ref={modifiedGapsRef} className="ribbon-diff-gaps" aria-hidden="true" />
      </div>
    </div>
  )
}
