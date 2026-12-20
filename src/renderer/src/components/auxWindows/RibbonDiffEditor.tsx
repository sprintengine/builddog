import type * as Monaco from 'monaco-editor'
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { useMonacoBaseTheme } from '../../hooks/useAppTheme'
import { remeasureMonacoFontsOnLoad, useCodeFontFamily } from '../../utils/fonts'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import { copy } from '../../../../shared/copy'
import { MonacoEditor } from '../editor/MonacoEditor'
import { GhostButton } from '../ui/Buttons'
import type { DiffEditorHandle } from './diffEditorHandle'
import { hideLines } from './hiddenLines'
import {
  blockEdges,
  blocksFromLineChanges,
  type DiffSide,
  type Fold,
  type LineMeasure,
  overviewMarks,
  type RibbonBlock,
  scrollAnchors,
  sideDecorations,
  syncScroll,
  unchangedFolds,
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
// When the viewer collapses unchanged lines, the same runs of unchanged lines
// are hidden on both sides (`unchangedFolds`), so the two sides stay level
// around each fold. A row in each editor says how many lines a fold hides and
// shows them again when it is clicked. Hiding lines goes through
// `hiddenLines.ts`, because Monaco has no public way to do it.

type CodeEditor = Monaco.editor.IStandaloneCodeEditor

/**
 * What the viewer holds once the editor has mounted. Its methods have the
 * names and the shapes of Monaco's diff editor where they mean the same thing,
 * so that the viewer's stepper, its change count and its keybindings read it
 * the way that they read the diff editor.
 */
export type RibbonDiffEditorHandle = DiffEditorHandle & {
  /** The changes as blocks, the form that the ribbons are drawn from. */
  getBlocks(): readonly RibbonBlock[]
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
    // A playing tour eases each step into view.
    smoothScrolling: options.smoothScrolling,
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

/** A fold's row in one editor, which React draws into the editor's view zone. */
type FoldRow = { key: string; node: HTMLElement; count: number; fold: number }

/** The fold row's height: the design system's smallest control, which the row's button is. */
function foldRowHeight(): number {
  const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--control-xs'))
  return Number.isFinite(value) && value > 0 ? value : 26
}

const LANES = { left: 1, right: 4, full: 7 } as const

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
  const [foldRows, setFoldRows] = useState<FoldRow[]>([])
  const foldControlRef = useRef<{ setCollapse(enabled: boolean): void; reveal(fold: number): void } | null>(null)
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
    let collapse = Boolean(withFont.hideUnchangedRegions?.enabled)
    // The folds that a person has opened, by their first original line. A new
    // diff closes them again, because its folds are not the same runs.
    const revealed = new Set<number>()
    const zones: Record<DiffSide, string[]> = { original: [], modified: [] }
    let shownFolds: Fold[] = []

    const measure = (): void => {
      edges = blockEdges(blocks, measureOf(left), measureOf(right))
      // Every unchanged line is anchored. With word wrap on, the two panes
      // wrap a line to different heights, and a tour's callout is a view zone
      // on one side only, so anchoring only the edges of the changes would let
      // the lines between them drift apart.
      const lines = unchangedLineAnchors(blocks, lastLine(left), measureOf(left), measureOf(right))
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

    // The ruler is drawn on a canvas, which cannot read a CSS variable, so
    // the theme's two diff inks are read from the page as colours.
    const rulerMarks = (): Monaco.editor.IModelDeltaDecoration[] => {
      const style = getComputedStyle(document.documentElement)
      const ink = {
        added: style.getPropertyValue('--sem-color-diff-added').trim(),
        removed: style.getPropertyValue('--sem-color-diff-removed').trim(),
      }
      return overviewMarks(blocks, lastLine(right)).map((mark) => ({
        range: new monaco.Range(mark.first, 1, mark.last, 1),
        options: { overviewRuler: { color: ink[mark.kind], position: LANES[mark.lane] } },
      }))
    }
    const decorateModified = (): void => {
      rightDecorations.set([...toDecorations('modified'), ...rulerMarks()])
    }
    // A change of theme changes the inks; the app marks it on the page's root.
    const themeWatch = new MutationObserver(decorateModified)
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-mode'] })

    // Hides the folded lines on both sides and puts a row above each fold.
    const applyFolds = (): void => {
      const folds: Fold[] = collapse
        ? unchangedFolds(blocks, lastLine(left)).filter((fold) => !revealed.has(fold.original.start))
        : []
      shownFolds = folds
      const rows: FoldRow[] = []
      for (const [side, editor] of [
        ['original', left],
        ['modified', right],
      ] as const) {
        hideLines(
          editor,
          folds.map((fold) => ({ first: fold[side].start, last: fold[side].end - 1 })),
        )
        editor.changeViewZones((accessor) => {
          for (const id of zones[side]) accessor.removeZone(id)
          zones[side] = folds.map((fold) => {
            const node = document.createElement('div')
            rows.push({
              key: `${side}:${fold.original.start}`,
              node,
              count: fold.original.end - fold.original.start,
              fold: fold.original.start,
            })
            // The row runs on across the line numbers, as a plain band.
            const margin = document.createElement('div')
            margin.className = 'ribbon-diff-fold-margin'
            return accessor.addZone({
              afterLineNumber: fold[side].start - 1,
              heightInPx: foldRowHeight(),
              domNode: node,
              marginDomNode: margin,
              // The line after the row is the first folded line, and Monaco
              // hides a zone that sits before a hidden line unless told not to.
              showInHiddenAreas: true,
              suppressMouseDown: true,
            })
          })
        })
      }
      setFoldRows(rows)
      measure()
      sync.resync()
    }
    foldControlRef.current = {
      setCollapse(enabled) {
        if (enabled === collapse) return
        collapse = enabled
        revealed.clear()
        applyFolds()
      },
      reveal(fold) {
        revealed.add(fold)
        applyFolds()
      },
    }

    const subscriptions: Monaco.IDisposable[] = [
      engine.onDidUpdateDiff(() => {
        blocks = blocksFromLineChanges(engine.getLineChanges() ?? [])
        leftDecorations.set(toDecorations('original'))
        decorateModified()
        revealed.clear()
        applyFolds()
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
    // A cursor that moves onto a folded line, as Find and Go to Line move it,
    // opens that fold on both sides, so that what it selects can be seen.
    // Replacing the text also moves the cursor, and that move opens nothing.
    for (const [side, editor] of [
      ['original', left],
      ['modified', right],
    ] as const) {
      subscriptions.push(
        editor.onDidChangeCursorPosition((event) => {
          if (event.reason === monaco.editor.CursorChangeReason.ContentFlush) return
          const selection = editor.getSelection()
          const lines = selection ? [selection.startLineNumber, selection.endLineNumber] : [event.position.lineNumber]
          const hit = shownFolds.filter((fold) =>
            lines.some((line) => line >= fold[side].start && line < fold[side].end),
          )
          if (hit.length === 0) return
          for (const fold of hit) revealed.add(fold.original.start)
          applyFolds()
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
        if (next.hideUnchangedRegions) foldControlRef.current?.setCollapse(Boolean(next.hideUnchangedRegions.enabled))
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
      themeWatch.disconnect()
      sync.dispose()
      leftDecorations.clear()
      rightDecorations.clear()
      // Let go of the models before the visible editors release them.
      engine.setModel(null)
      engine.dispose()
      engineRef.current = null
      foldControlRef.current = null
      setFoldRows([])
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
    foldControlRef.current?.setCollapse(Boolean(withFont.hideUnchangedRegions?.enabled))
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
      {foldRows.map((row) =>
        createPortal(
          <GhostButton
            size="xs"
            align="start"
            className="ribbon-diff-fold"
            onClick={() => foldControlRef.current?.reveal(row.fold)}
          >
            {copy.auxWindows.ribbonDiffEditor.unchangedLines(row.count)}
          </GhostButton>,
          row.node,
          row.key,
        ),
      )}
    </div>
  )
}
