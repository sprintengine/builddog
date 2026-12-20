import { describe, expect, it, vi } from 'vitest'

import {
  blockEdges,
  blocksFromLineChanges,
  type LineChangeLike,
  type LineMeasure,
  mapScroll,
  overviewMarks,
  RIBBON_CLASSES,
  ribbonPath,
  type ScrollablePane,
  scrollAnchors,
  sideDecorations,
  syncScroll,
  unchangedFolds,
  unchangedLineAnchors,
  visibleGaps,
  visibleRibbons,
} from './ribbonDiffModel'

const LINE = 20

/** Every line is LINE pixels tall, as it is with word wrap off. */
const even: LineMeasure = { top: (line) => (line - 1) * LINE, bottom: (line) => line * LINE }

/** Lines whose heights are given, as they are when some lines wrap. */
function measured(heights: number[]): LineMeasure {
  const tops = [0]
  for (const height of heights) tops.push(tops[tops.length - 1] + height)
  return { top: (line) => tops[line - 1], bottom: (line) => tops[line] }
}

function change(o0: number, o1: number, m0: number, m1: number, chars?: LineChangeLike['charChanges']): LineChangeLike {
  return {
    originalStartLineNumber: o0,
    originalEndLineNumber: o1,
    modifiedStartLineNumber: m0,
    modifiedEndLineNumber: m1,
    charChanges: chars,
  }
}

describe('blocksFromLineChanges', () => {
  it('reads a change on both sides as an end-exclusive span on each', () => {
    const [block] = blocksFromLineChanges([change(22, 24, 25, 29)])
    expect(block.kind).toBe('changed')
    expect(block.original).toEqual({ start: 22, end: 25 })
    expect(block.modified).toEqual({ start: 25, end: 30 })
  })

  it('reads an insertion as an empty span before the line that follows it', () => {
    // Monaco: two lines inserted after original line 2.
    const [block] = blocksFromLineChanges([change(2, 0, 3, 4)])
    expect(block.kind).toBe('added')
    expect(block.original).toEqual({ start: 3, end: 3 })
    expect(block.modified).toEqual({ start: 3, end: 5 })
  })

  it('reads an insertion at the top of the file as an empty span before line 1', () => {
    const [block] = blocksFromLineChanges([change(0, 0, 1, 2)])
    expect(block.original).toEqual({ start: 1, end: 1 })
  })

  it('reads a deletion at the end of the file as an empty span after the last line', () => {
    // The modified file has 10 lines; original lines 11 and 12 are gone.
    const [block] = blocksFromLineChanges([change(11, 12, 10, 0)])
    expect(block.kind).toBe('removed')
    expect(block.original).toEqual({ start: 11, end: 13 })
    expect(block.modified).toEqual({ start: 11, end: 11 })
  })

  it('keeps the words that differ, and drops the empty halves of a word change', () => {
    const [block] = blocksFromLineChanges([
      change(5, 5, 5, 5, [
        {
          originalStartLineNumber: 5,
          originalStartColumn: 10,
          originalEndLineNumber: 5,
          originalEndColumn: 15,
          modifiedStartLineNumber: 5,
          modifiedStartColumn: 10,
          modifiedEndLineNumber: 5,
          modifiedEndColumn: 20,
        },
        // A word that was only inserted: nothing on the original side.
        {
          originalStartLineNumber: 5,
          originalStartColumn: 30,
          originalEndLineNumber: 5,
          originalEndColumn: 30,
          modifiedStartLineNumber: 5,
          modifiedStartColumn: 35,
          modifiedEndLineNumber: 5,
          modifiedEndColumn: 40,
        },
      ]),
    ])
    expect(block.originalWords).toEqual([{ startLine: 5, startColumn: 10, endLine: 5, endColumn: 15 }])
    expect(block.modifiedWords).toEqual([
      { startLine: 5, startColumn: 10, endLine: 5, endColumn: 20 },
      { startLine: 5, startColumn: 35, endLine: 5, endColumn: 40 },
    ])
  })

  it('has no words for a change on one side only', () => {
    const [block] = blocksFromLineChanges([change(2, 0, 3, 4, [])])
    expect(block.originalWords).toEqual([])
    expect(block.modifiedWords).toEqual([])
  })
})

describe('sideDecorations', () => {
  const blocks = blocksFromLineChanges([
    change(0, 0, 1, 1), // added at the top
    change(2, 0, 4, 5), // added after original line 2
    change(6, 7, 7, 0), // removed: original 6 and 7, after modified line 7
    change(9, 9, 10, 10, [
      {
        originalStartLineNumber: 9,
        originalStartColumn: 3,
        originalEndLineNumber: 9,
        originalEndColumn: 8,
        modifiedStartLineNumber: 10,
        modifiedStartColumn: 3,
        modifiedEndLineNumber: 10,
        modifiedEndColumn: 9,
      },
    ]),
  ])

  it('gives the original side its removed lines and the words in them that differ', () => {
    expect(sideDecorations(blocks, 'original')).toEqual([
      {
        range: { startLine: 6, startColumn: 1, endLine: 7, endColumn: 1 },
        wholeLine: true,
        className: RIBBON_CLASSES.removedLine,
      },
      {
        range: { startLine: 9, startColumn: 1, endLine: 9, endColumn: 1 },
        wholeLine: true,
        className: RIBBON_CLASSES.removedLine,
      },
      {
        range: { startLine: 9, startColumn: 3, endLine: 9, endColumn: 8 },
        wholeLine: false,
        className: RIBBON_CLASSES.removedWord,
      },
    ])
  })

  it('gives the modified side its added lines and the words in them that differ', () => {
    expect(sideDecorations(blocks, 'modified')).toEqual([
      {
        range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 },
        wholeLine: true,
        className: RIBBON_CLASSES.addedLine,
      },
      {
        range: { startLine: 4, startColumn: 1, endLine: 5, endColumn: 1 },
        wholeLine: true,
        className: RIBBON_CLASSES.addedLine,
      },
      {
        range: { startLine: 10, startColumn: 1, endLine: 10, endColumn: 1 },
        wholeLine: true,
        className: RIBBON_CLASSES.addedLine,
      },
      {
        range: { startLine: 10, startColumn: 3, endLine: 10, endColumn: 9 },
        wholeLine: false,
        className: RIBBON_CLASSES.addedWord,
      },
    ])
  })
})

describe('visibleGaps', () => {
  // Added after original line 2, removed after modified line 7, and added at
  // the top of the file.
  const blocks = blocksFromLineChanges([change(0, 0, 1, 1), change(2, 0, 4, 5), change(6, 7, 7, 0)])
  const edges = blockEdges(blocks, even, even)

  it("marks each change once, on the side that has no lines, in the other side's colour", () => {
    expect(visibleGaps(blocks, edges, { original: 0, modified: 0 }, 400)).toEqual([
      { side: 'original', kind: 'added', y: 0 },
      { side: 'original', kind: 'added', y: 2 * LINE },
      { side: 'modified', kind: 'removed', y: 7 * LINE },
    ])
  })

  it('measures a wrapped line once, so its gap is drawn once at the bottom of it', () => {
    // Original line 2 wraps to three rows.
    const wrapped = blockEdges(blocks, measured([20, 60, 20, 20, 20, 20, 20]), even)
    const gaps = visibleGaps(blocks, wrapped, { original: 10, modified: 0 }, 400)
    expect(gaps.filter((gap) => gap.side === 'original').map((gap) => gap.y)).toEqual([70])
  })
})

describe('overviewMarks', () => {
  it('marks added lines in place, removed lines where they would go, and a change in both colours', () => {
    const blocks = blocksFromLineChanges([change(2, 0, 3, 4), change(6, 7, 8, 0), change(9, 9, 10, 11)])
    expect(overviewMarks(blocks, 20)).toEqual([
      { first: 3, last: 4, kind: 'added', lane: 'full' },
      { first: 8, last: 8, kind: 'removed', lane: 'full' },
      { first: 10, last: 11, kind: 'removed', lane: 'left' },
      { first: 10, last: 11, kind: 'added', lane: 'right' },
    ])
  })

  it('puts a removal at the top of the file on line 1', () => {
    expect(overviewMarks(blocksFromLineChanges([change(1, 2, 0, 0)]), 20)).toEqual([
      { first: 1, last: 1, kind: 'removed', lane: 'full' },
    ])
  })
})

describe('unchangedFolds', () => {
  it('folds the unchanged runs on both sides alike, with context next to each change', () => {
    // Original line 20 became modified lines 20 to 24; 60 original lines.
    const folds = unchangedFolds(blocksFromLineChanges([change(20, 20, 20, 24)]), 60)
    expect(folds).toEqual([
      // From the top of the file to three lines above the change.
      { original: { start: 1, end: 17 }, modified: { start: 1, end: 17 } },
      // From three lines below the change to the end of the file, four lines further down on the modified side.
      { original: { start: 24, end: 61 }, modified: { start: 28, end: 65 } },
    ])
    for (const fold of folds) {
      expect(fold.original.end - fold.original.start).toBe(fold.modified.end - fold.modified.start)
    }
  })

  it('keeps context on both ends of a run between two changes, and leaves a short run in view', () => {
    const blocks = blocksFromLineChanges([change(5, 5, 5, 5), change(20, 20, 20, 20), change(27, 27, 27, 27)])
    // 6 to 19 folds to 9 to 16; 21 to 26 is too short once its context is kept.
    expect(unchangedFolds(blocks, 27)).toEqual([{ original: { start: 9, end: 17 }, modified: { start: 9, end: 17 } }])
  })

  it('folds nothing in a file with no changes', () => {
    expect(unchangedFolds([], 500)).toEqual([])
  })
})

describe('blockEdges', () => {
  it('measures each side of a change from the top of its first line to the bottom of its last', () => {
    const blocks = blocksFromLineChanges([change(22, 24, 25, 29)])
    expect(blockEdges(blocks, even, even)).toEqual([
      { originalTop: 21 * LINE, originalBottom: 24 * LINE, modifiedTop: 24 * LINE, modifiedBottom: 29 * LINE },
    ])
  })

  it('puts an empty side on the boundary between the two lines around it', () => {
    const blocks = blocksFromLineChanges([change(2, 0, 3, 4), change(0, 0, 1, 1)])
    const [middle, top] = blockEdges(blocks, even, even)
    expect(middle.originalTop).toBe(2 * LINE)
    expect(middle.originalBottom).toBe(2 * LINE)
    expect(top.originalTop).toBe(0)
    expect(top.originalBottom).toBe(0)
  })

  it('follows lines of different heights, as wrapped lines are', () => {
    const blocks = blocksFromLineChanges([change(2, 3, 2, 2)])
    const wrapped = measured([20, 60, 40, 20])
    expect(blockEdges(blocks, wrapped, even)).toEqual([
      { originalTop: 20, originalBottom: 120, modifiedTop: 20, modifiedBottom: 40 },
    ])
  })
})

describe('mapScroll', () => {
  // Original: 30 lines. A change replaces original lines 11 and 12 with
  // modified lines 11 to 16, and two lines are added after original line 20.
  const blocks = blocksFromLineChanges([change(11, 12, 11, 16), change(20, 0, 25, 26)])
  const edges = blockEdges(blocks, even, even)
  const anchors = scrollAnchors(edges, { original: 30 * LINE, modified: 36 * LINE })

  it('keeps unchanged lines level before the first change', () => {
    expect(mapScroll(anchors, 5 * LINE, 'original')).toBe(5 * LINE)
    expect(mapScroll(anchors, 5 * LINE, 'modified')).toBe(5 * LINE)
  })

  it('keeps unchanged lines level between two changes', () => {
    // Original line 15 is modified line 19.
    expect(mapScroll(anchors, 14 * LINE, 'original')).toBe(18 * LINE)
    expect(mapScroll(anchors, 18 * LINE, 'modified')).toBe(14 * LINE)
  })

  it('moves the other side proportionally across a change', () => {
    // Halfway down the original's two lines is halfway down the modified's six.
    expect(mapScroll(anchors, 11 * LINE, 'original')).toBe(13 * LINE)
    expect(mapScroll(anchors, 13 * LINE, 'modified')).toBe(11 * LINE)
  })

  it('takes a side with no lines in a change to the end of the other side of it', () => {
    // The insertion sits at original offset 20 lines; the lines after it are
    // level with the modified lines after the two added ones.
    expect(mapScroll(anchors, 20 * LINE, 'original')).toBe(26 * LINE)
    // From inside the added lines, the original stays on the boundary.
    expect(mapScroll(anchors, 24.5 * LINE, 'modified')).toBe(20 * LINE)
  })

  it('keeps going one to one past the end of the file', () => {
    expect(mapScroll(anchors, 31 * LINE, 'original')).toBe(37 * LINE)
  })

  it('maps one to one when there is nothing to anchor', () => {
    expect(mapScroll([], 123, 'original')).toBe(123)
  })
})

describe('unchangedLineAnchors', () => {
  it('keeps unchanged lines level when they wrap to different heights on each side', () => {
    // Original line 3 was changed into modified lines 3 and 4. The unchanged
    // lines after it wrap differently: the narrower original pane wraps line
    // 5 to three rows, which the modified pane fits on one.
    const blocks = blocksFromLineChanges([change(3, 3, 3, 4)])
    const original = measured([20, 20, 20, 20, 60, 20, 20])
    const modified = measured([20, 20, 20, 20, 20, 20, 20, 20])
    const edges = blockEdges(blocks, original, modified)
    const ends = { original: original.bottom(7), modified: modified.bottom(8) }
    const lines = unchangedLineAnchors(blocks, 7, original, modified)
    expect(lines.map((anchor) => anchor.original)).toEqual([0, 20, 60, 80, 140, 160])
    const anchors = scrollAnchors(edges, ends, lines)
    // Original line 6 is modified line 7, at the top of both panes.
    expect(mapScroll(anchors, original.top(6), 'original')).toBe(modified.top(7))
    expect(mapScroll(anchors, modified.top(7), 'modified')).toBe(original.top(6))
    // Anchoring only the change edges lets the same line drift.
    expect(mapScroll(scrollAnchors(edges, ends), original.top(6), 'original')).not.toBe(modified.top(7))
  })

  it('maps a long file the same way with a search as by walking every anchor', () => {
    const blocks = blocksFromLineChanges([change(100, 120, 100, 104), change(500, 0, 485, 520)])
    const anchors = scrollAnchors(blockEdges(blocks, even, even), { original: 2000 * LINE, modified: 2020 * LINE }, [
      ...unchangedLineAnchors(blocks, 2000, even, even),
    ])
    const walk = (offset: number): number => {
      for (let i = anchors.length - 2; i >= 0; i--) {
        const a = anchors[i]
        const b = anchors[i + 1]
        if (offset < a.original || offset > b.original) continue
        if (b.original === a.original) return b.modified
        return a.modified + ((offset - a.original) * (b.modified - a.modified)) / (b.original - a.original)
      }
      return NaN
    }
    for (const offset of [5, 1990, 2010, 2390, 2400, 9980, 10000, 30000]) {
      expect(mapScroll(anchors, offset, 'original')).toBe(walk(offset))
    }
  })
})

describe('scrollAnchors', () => {
  it('starts at the top, takes each change top and bottom, and ends at the end', () => {
    const edges = [{ originalTop: 40, originalBottom: 80, modifiedTop: 40, modifiedBottom: 40 }]
    expect(scrollAnchors(edges, { original: 200, modified: 160 })).toEqual([
      { original: 0, modified: 0 },
      { original: 40, modified: 40 },
      { original: 80, modified: 40 },
      { original: 200, modified: 160 },
    ])
  })

  it('takes the anchors of a 200,000-line file without running out of stack', () => {
    const lines = Array.from({ length: 200_000 }, (_, i) => ({ original: i * LINE, modified: i * LINE }))
    const ends = { original: 200_000 * LINE, modified: 200_000 * LINE }
    const anchors = scrollAnchors([], ends, lines)
    expect(anchors).toHaveLength(200_002)
    expect(mapScroll(anchors, 123_456 * LINE, 'original')).toBe(123_456 * LINE)
  })

  it('never runs backwards, whatever it is measured with', () => {
    const edges = [{ originalTop: 40, originalBottom: 30, modifiedTop: 40, modifiedBottom: 60 }]
    const anchors = scrollAnchors(edges, { original: 20, modified: 100 })
    for (let i = 1; i < anchors.length; i++) {
      expect(anchors[i].original).toBeGreaterThanOrEqual(anchors[i - 1].original)
      expect(anchors[i].modified).toBeGreaterThanOrEqual(anchors[i - 1].modified)
    }
  })
})

describe('ribbonPath', () => {
  it('draws a band whose two long edges curve through the middle of the gutter', () => {
    expect(ribbonPath({ leftTop: 40, leftBottom: 100, rightTop: 60, rightBottom: 200 }, 36)).toBe(
      'M0 40 C18 40 18 60 36 60 L36 200 C18 200 18 100 0 100 Z',
    )
  })

  it('narrows to a point on the side that has no lines', () => {
    expect(ribbonPath({ leftTop: 40, leftBottom: 40, rightTop: 40, rightBottom: 80 }, 34)).toBe(
      'M0 40 C17 40 17 40 34 40 L34 80 C17 80 17 40 0 40 Z',
    )
  })

  it('rounds to a tenth of a pixel', () => {
    expect(ribbonPath({ leftTop: 1.234, leftBottom: 2.25, rightTop: 3.333, rightBottom: 4.06 }, 35)).toBe(
      'M0 1.2 C17.5 1.2 17.5 3.3 35 3.3 L35 4.1 C17.5 4.1 17.5 2.3 0 2.3 Z',
    )
  })
})

describe('visibleRibbons', () => {
  const blocks = blocksFromLineChanges([change(3, 3, 3, 5), change(20, 0, 23, 24), change(50, 51, 52, 0)])
  const edges = blockEdges(blocks, even, even)

  it('places each ribbon by how far each side has scrolled', () => {
    const [first] = visibleRibbons(blocks, edges, { original: 20, modified: 40 }, 36, 400)
    expect(first.kind).toBe('changed')
    expect(first.d).toBe(ribbonPath({ leftTop: 20, leftBottom: 40, rightTop: 0, rightBottom: 60 }, 36))
  })

  it('leaves out the ribbons that are wholly above or below the gutter', () => {
    const shown = visibleRibbons(blocks, edges, { original: 0, modified: 0 }, 36, 300)
    expect(shown.map((ribbon) => ribbon.block)).toEqual([0])
    const lower = visibleRibbons(blocks, edges, { original: 380, modified: 420 }, 36, 300)
    expect(lower.map((ribbon) => [ribbon.block, ribbon.kind])).toEqual([[1, 'added']])
  })

  it('keeps a ribbon that one side still shows while the other has scrolled past it', () => {
    // The left half is above the gutter; the right half is still in it.
    const shown = visibleRibbons(blocks, edges, { original: 200, modified: 0 }, 36, 300)
    expect(shown.map((ribbon) => ribbon.block)).toContain(0)
  })
})

describe('syncScroll', () => {
  type Listener = Parameters<ScrollablePane['onDidScrollChange']>[0]

  /** A pane that fires its scroll event synchronously, as Monaco's editor does. */
  function pane(): ScrollablePane & { top: number; left: number; listeners: Set<Listener>; scroll(top: number): void } {
    const self = {
      top: 0,
      left: 0,
      listeners: new Set<Listener>(),
      getScrollTop: () => self.top,
      setScrollTop(value: number) {
        if (value === self.top) return
        self.top = value
        for (const l of [...self.listeners])
          l({ scrollTop: value, scrollLeft: self.left, scrollTopChanged: true, scrollLeftChanged: false })
      },
      setScrollLeft(value: number) {
        if (value === self.left) return
        self.left = value
        for (const l of [...self.listeners])
          l({ scrollTop: self.top, scrollLeft: value, scrollTopChanged: false, scrollLeftChanged: true })
      },
      onDidScrollChange(listener: Listener) {
        self.listeners.add(listener)
        return { dispose: () => self.listeners.delete(listener) }
      },
      scroll(top: number) {
        self.setScrollTop(top)
      },
    }
    return self
  }

  // The modified side has four extra lines from original line 10 on.
  const anchors = scrollAnchors(blockEdges(blocksFromLineChanges([change(9, 0, 10, 13)]), even, even), {
    original: 40 * LINE,
    modified: 44 * LINE,
  })

  it('moves the other pane to the level offset, and draws once both have moved', () => {
    const original = pane()
    const modified = pane()
    const drawn = vi.fn(() => [original.top, modified.top])
    syncScroll({ original, modified }, () => anchors, drawn)
    original.scroll(20 * LINE)
    expect(modified.top).toBe(24 * LINE)
    expect(drawn).toHaveBeenCalledTimes(1)
    expect(drawn.mock.results[0].value).toEqual([20 * LINE, 24 * LINE])
    modified.scroll(30 * LINE)
    expect(original.top).toBe(26 * LINE)
  })

  it('does not take the pane that follows for a lead', () => {
    const original = pane()
    const modified = pane()
    const setOriginal = vi.spyOn(original, 'setScrollTop')
    syncScroll(
      { original, modified },
      () => anchors,
      () => undefined,
    )
    original.scroll(5 * LINE)
    // Once by the test itself, and never again by the follower's echo.
    expect(setOriginal).toHaveBeenCalledTimes(1)
  })

  it('scrolls both panes sideways together', () => {
    const original = pane()
    const modified = pane()
    syncScroll(
      { original, modified },
      () => anchors,
      () => undefined,
    )
    modified.setScrollLeft(120)
    expect(original.left).toBe(120)
  })

  it('levels the panes again from the side that led last', () => {
    const original = pane()
    const modified = pane()
    const sync = syncScroll(
      { original, modified },
      () => anchors,
      () => undefined,
    )
    // Before anyone has scrolled, the modified side leads.
    modified.top = 30 * LINE
    sync.resync()
    expect(original.top).toBe(26 * LINE)
    // The original is scrolled to the boundary where the four lines were
    // added; the modified side follows to the end of them. A resync from the
    // modified side would now pull the original elsewhere; from the original
    // side, it stays put.
    original.scroll(9 * LINE)
    expect(modified.top).toBe(13 * LINE)
    modified.top = 11 * LINE
    sync.resync()
    expect(original.top).toBe(9 * LINE)
    expect(modified.top).toBe(13 * LINE)
  })

  it('leaves the other pane where it is when a pane scrolls only sideways', () => {
    const original = pane()
    const modified = pane()
    syncScroll(
      { original, modified },
      () => anchors,
      () => undefined,
    )
    // The modified pane reads inside the four added lines, where the
    // original pane sits on their boundary.
    modified.scroll(11 * LINE)
    expect(original.top).toBe(9 * LINE)
    original.setScrollLeft(100)
    expect(modified.left).toBe(100)
    expect(modified.top).toBe(11 * LINE)
  })

  it('stops following once disposed', () => {
    const original = pane()
    const modified = pane()
    syncScroll(
      { original, modified },
      () => anchors,
      () => undefined,
    ).dispose()
    original.scroll(100)
    expect(modified.top).toBe(0)
  })
})
