// The model behind the side-by-side diff that joins its two sides with
// ribbons (RibbonDiffEditor.tsx). Each side keeps its own lines with no
// padding, so a change can be taller on one side than on the other. A curved
// band in the gutter between them joins the top and bottom of a change on the
// left to the top and bottom of the same change on the right.
//
// Nothing here knows about React or Monaco. The editor hands in Monaco's line
// changes and a way to measure where a line sits, and gets back the blocks,
// the decorations, the ribbons and the scroll mapping as plain data. That is
// what lets the geometry be tested without an editor.

/** Lines on one side, numbered from 1, with `end` excluded. A side that has
 *  no lines in a change has `start === end`: the line before which its lines
 *  would go. */
export type LineSpan = { start: number; end: number }

/** A run of characters on one side, in Monaco's 1-based lines and columns,
 *  with the end column excluded. */
export type CharSpan = { startLine: number; startColumn: number; endLine: number; endColumn: number }

export type RibbonBlockKind = 'removed' | 'added' | 'changed'

/** One change, with the words inside it that differ. */
export type RibbonBlock = {
  kind: RibbonBlockKind
  original: LineSpan
  modified: LineSpan
  originalWords: CharSpan[]
  modifiedWords: CharSpan[]
}

/** The fields of Monaco's `ICharChange` that a block reads. */
export type CharChangeLike = {
  originalStartLineNumber: number
  originalStartColumn: number
  originalEndLineNumber: number
  originalEndColumn: number
  modifiedStartLineNumber: number
  modifiedStartColumn: number
  modifiedEndLineNumber: number
  modifiedEndColumn: number
}

/** The fields of Monaco's `ILineChange` that a block reads. */
export type LineChangeLike = {
  originalStartLineNumber: number
  originalEndLineNumber: number
  modifiedStartLineNumber: number
  modifiedEndLineNumber: number
  charChanges?: readonly CharChangeLike[] | undefined
}

export type DiffSide = 'original' | 'modified'

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

// Monaco writes a side that has no lines as `end === 0`, with `start` set to
// the line AFTER which the other side's lines go (0 at the top of the file).
// A block keeps the line before which they go instead, so that both kinds of
// span read the same way.
function spanOf(start: number, end: number): LineSpan {
  if (end === 0) return { start: start + 1, end: start + 1 }
  return { start, end: end + 1 }
}

function nonEmpty(span: CharSpan): boolean {
  return span.startLine !== span.endLine || span.startColumn !== span.endColumn
}

/** Monaco's line changes, as blocks in the order that they come down the file. */
export function blocksFromLineChanges(changes: readonly LineChangeLike[]): RibbonBlock[] {
  return changes.map((change) => {
    const original = spanOf(change.originalStartLineNumber, change.originalEndLineNumber)
    const modified = spanOf(change.modifiedStartLineNumber, change.modifiedEndLineNumber)
    const kind: RibbonBlockKind =
      original.start === original.end ? 'added' : modified.start === modified.end ? 'removed' : 'changed'
    const chars = kind === 'changed' ? (change.charChanges ?? []) : []
    return {
      kind,
      original,
      modified,
      originalWords: chars
        .map((c) => ({
          startLine: c.originalStartLineNumber,
          startColumn: c.originalStartColumn,
          endLine: c.originalEndLineNumber,
          endColumn: c.originalEndColumn,
        }))
        .filter(nonEmpty),
      modifiedWords: chars
        .map((c) => ({
          startLine: c.modifiedStartLineNumber,
          startColumn: c.modifiedStartColumn,
          endLine: c.modifiedEndLineNumber,
          endColumn: c.modifiedEndColumn,
        }))
        .filter(nonEmpty),
    }
  })
}

/* ------------------------------------------------------------------ *
 * Decorations
 * ------------------------------------------------------------------ */

/** The classes that ribbonDiff.css styles. */
export const RIBBON_CLASSES = {
  removedLine: 'ribbon-diff-removed-line',
  addedLine: 'ribbon-diff-added-line',
  removedWord: 'ribbon-diff-removed-word',
  addedWord: 'ribbon-diff-added-word',
} as const

/** A decoration as plain data. The editor turns each into Monaco's own. */
export type SideDecoration = {
  range: CharSpan
  /** A whole-line decoration is drawn across the text and the line numbers. */
  wholeLine: boolean
  className: string
}

function lineRange(first: number, last: number): CharSpan {
  return { startLine: first, startColumn: 1, endLine: last, endColumn: 1 }
}

/**
 * The decorations for one side. Its own lines in a change get the soft
 * background, and the words that differ get the strong one. A change that has
 * no lines on this side is marked by `visibleGaps` instead, because a
 * decoration on a wrapped line is drawn once on every row that it wraps to.
 */
export function sideDecorations(blocks: readonly RibbonBlock[], side: DiffSide): SideDecoration[] {
  const out: SideDecoration[] = []
  const removedSide = side === 'original'
  for (const block of blocks) {
    const span = block[side]
    if (span.start < span.end) {
      out.push({
        range: lineRange(span.start, span.end - 1),
        wholeLine: true,
        className: removedSide ? RIBBON_CLASSES.removedLine : RIBBON_CLASSES.addedLine,
      })
      for (const word of removedSide ? block.originalWords : block.modifiedWords) {
        out.push({
          range: word,
          wholeLine: false,
          className: removedSide ? RIBBON_CLASSES.removedWord : RIBBON_CLASSES.addedWord,
        })
      }
    }
  }
  return out
}

/** Where a change shows in the modified side's overview ruler, and in which colour. */
export type OverviewMark = { first: number; last: number; kind: 'removed' | 'added'; lane: 'left' | 'right' | 'full' }

/**
 * The marks down the right edge of the modified side. Added lines are marked
 * where they are. Removed lines have no lines on that side, so they are marked
 * on the line where they would go. A change on both sides is marked in both
 * colours, removed on the left of the ruler and added on the right.
 */
export function overviewMarks(blocks: readonly RibbonBlock[], modifiedLineCount: number): OverviewMark[] {
  return blocks.flatMap((block): OverviewMark[] => {
    const span = block.modified
    if (block.kind === 'removed') {
      const line = Math.max(1, Math.min(span.start - 1, modifiedLineCount))
      return [{ first: line, last: line, kind: 'removed', lane: 'full' }]
    }
    const first = span.start
    const last = span.end - 1
    if (block.kind === 'added') return [{ first, last, kind: 'added', lane: 'full' }]
    return [
      { first, last, kind: 'removed', lane: 'left' },
      { first, last, kind: 'added', lane: 'right' },
    ]
  })
}

/* ------------------------------------------------------------------ *
 * Folding unchanged lines
 * ------------------------------------------------------------------ */

/** A run of unchanged lines to hide: the same number of lines on each side. */
export type Fold = { original: LineSpan; modified: LineSpan }

/** The lines of context that stay in view on each side of a change, as Monaco's own collapse keeps. */
export const FOLD_CONTEXT_LINES = 3
/** A run shorter than this stays in view: a row that hides two lines saves nothing. */
export const FOLD_MINIMUM_LINES = 3

/**
 * The runs of unchanged lines that collapse, each leaving a few lines of
 * context next to the changes around it. Both sides of an unchanged run have
 * the same lines, so a fold hides the same number of lines on each side, and
 * the two sides stay level around it. A file with no changes has nothing to
 * show context around, and folds nothing.
 */
export function unchangedFolds(
  blocks: readonly RibbonBlock[],
  originalLineCount: number,
  context = FOLD_CONTEXT_LINES,
  minimum = FOLD_MINIMUM_LINES,
): Fold[] {
  if (blocks.length === 0) return []
  const folds: Fold[] = []
  const run = (o: number, m: number, until: number, atTop: boolean, atBottom: boolean): void => {
    const start = o + (atTop ? 0 : context)
    const end = until - (atBottom ? 0 : context)
    if (end - start < minimum) return
    const shift = m - o
    folds.push({ original: { start, end }, modified: { start: start + shift, end: end + shift } })
  }
  let o = 1
  let m = 1
  blocks.forEach((block, index) => {
    run(o, m, block.original.start, index === 0, false)
    o = block.original.end
    m = block.modified.end
  })
  run(o, m, originalLineCount + 1, false, true)
  return folds
}

/* ------------------------------------------------------------------ *
 * Geometry
 * ------------------------------------------------------------------ */

/**
 * Where a line starts and ends on one side, in the editor's content pixels (0
 * is the top of line 1, before any scrolling). Monaco answers both through
 * `getTopForLineNumber` and `getBottomForLineNumber`, which already count
 * wrapped lines and leave out any view zone that sits between two lines.
 */
export type LineMeasure = { top(line: number): number; bottom(line: number): number }

/** A block's top and bottom on each side, in content pixels. */
export type BlockEdges = {
  originalTop: number
  originalBottom: number
  modifiedTop: number
  modifiedBottom: number
}

// An empty span sits on the line between two lines: the bottom of the line
// before it, or the top of line 1 when it is at the top of the file.
function spanEdges(span: LineSpan, measure: LineMeasure): [number, number] {
  if (span.start < span.end) return [measure.top(span.start), measure.bottom(span.end - 1)]
  const at = span.start > 1 ? measure.bottom(span.start - 1) : measure.top(1)
  return [at, at]
}

export function blockEdges(blocks: readonly RibbonBlock[], original: LineMeasure, modified: LineMeasure): BlockEdges[] {
  return blocks.map((block) => {
    const [originalTop, originalBottom] = spanEdges(block.original, original)
    const [modifiedTop, modifiedBottom] = spanEdges(block.modified, modified)
    return { originalTop, originalBottom, modifiedTop, modifiedBottom }
  })
}

/* ------------------------------------------------------------------ *
 * Scroll mapping
 * ------------------------------------------------------------------ */

/** A pair of content offsets that are level with each other. */
export type ScrollAnchor = { original: number; modified: number }

/**
 * The points that scrolling keeps level: the top of each file, the top and
 * the bottom of each change, any `lines` given, and the end of each file.
 * Between two anchors the lines are either unchanged, so both sides move
 * together, or inside one change, so each side moves across its own half of
 * the change in proportion.
 */
export function scrollAnchors(
  edges: readonly BlockEdges[],
  ends: ScrollAnchor,
  lines: readonly ScrollAnchor[] = [],
): ScrollAnchor[] {
  const anchors: ScrollAnchor[] = [{ original: 0, modified: 0 }]
  for (const edge of edges) {
    anchors.push({ original: edge.originalTop, modified: edge.modifiedTop })
    anchors.push({ original: edge.originalBottom, modified: edge.modifiedBottom })
  }
  if (lines.length > 0) {
    for (const line of lines) anchors.push(line)
    // Both lists run down the file, so ordering them by both offsets puts
    // each unchanged line between the changes around it.
    anchors.sort((a, b) => a.original - b.original || a.modified - b.modified)
  }
  anchors.push(ends)
  // Measured offsets only ever go down the file, but a rounding error or a
  // file that changed under the measure must not send the mapping backwards.
  for (let i = 1; i < anchors.length; i++) {
    anchors[i] = {
      original: Math.max(anchors[i].original, anchors[i - 1].original),
      modified: Math.max(anchors[i].modified, anchors[i - 1].modified),
    }
  }
  return anchors
}

/**
 * The top of every unchanged line on both sides, as anchors. With word wrap
 * on, the two panes are not the same width, so one unchanged line can wrap
 * to a different height on each side, and anchoring only the edges of the
 * changes would let the lines between them drift apart.
 *
 * The lines of a fold are all at one height, so its first line stands for
 * them. Asking Monaco for a hidden line walks back to the nearest one in view,
 * which over a long fold is the square of its length.
 */
export function unchangedLineAnchors(
  blocks: readonly RibbonBlock[],
  originalLineCount: number,
  original: LineMeasure,
  modified: LineMeasure,
  folds: readonly Fold[] = [],
): ScrollAnchor[] {
  const out: ScrollAnchor[] = []
  const foldEnds = new Map(folds.map((fold) => [fold.original.start, fold.original.end]))
  let o = 1
  let m = 1
  const run = (until: number): void => {
    while (o < until) {
      out.push({ original: original.top(o), modified: modified.top(m) })
      const next = Math.min(foldEnds.get(o) ?? o + 1, until)
      m += next - o
      o = next
    }
  }
  for (const block of blocks) {
    run(block.original.start)
    o = block.original.end
    m = block.modified.end
  }
  run(originalLineCount + 1)
  return out
}

/**
 * The offset on the other side that is level with `offset` on side `from`.
 *
 * When the side that scrolled has no lines in a change, its half of the
 * change has no height, and the other side's whole half sits at that one
 * offset. The mapping takes the end of it, so that the unchanged lines after
 * the change stay level. The cost is a jump past the other side's lines,
 * which is how an unaligned two-pane diff has to behave there.
 */
export function mapScroll(anchors: readonly ScrollAnchor[], offset: number, from: DiffSide): number {
  const to: DiffSide = from === 'original' ? 'modified' : 'original'
  if (anchors.length === 0) return offset
  const first = anchors[0]
  if (offset <= first[from]) return first[to] + (offset - first[from])
  // The last anchor at or above `offset`. Taking the last one is what sends a
  // change that has no height on this side to its end on the other side.
  let low = 0
  let high = anchors.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (anchors[middle][from] <= offset) low = middle
    else high = middle - 1
  }
  const a = anchors[low]
  const b = anchors[low + 1]
  if (!b) return a[to] + (offset - a[from])
  return a[to] + ((offset - a[from]) * (b[to] - a[to])) / (b[from] - a[from])
}

/* ------------------------------------------------------------------ *
 * Ribbons
 * ------------------------------------------------------------------ */

/** A ribbon's four corners, in pixels from the top of the gutter. */
export type RibbonCorners = { leftTop: number; leftBottom: number; rightTop: number; rightBottom: number }

export type Ribbon = { kind: RibbonBlockKind; block: number; d: string }

const round = (value: number): number => Math.round(value * 10) / 10

/**
 * The band from a change's top and bottom on the left to its top and bottom
 * on the right, across a gutter `width` wide. Each long edge is a cubic curve
 * whose two control points sit halfway across, so the band leaves and meets
 * each side level.
 */
export function ribbonPath(corners: RibbonCorners, width: number): string {
  const c = round(width / 2)
  const w = round(width)
  const l0 = round(corners.leftTop)
  const l1 = round(corners.leftBottom)
  const r0 = round(corners.rightTop)
  const r1 = round(corners.rightBottom)
  return `M0 ${l0} C${c} ${l0} ${c} ${r0} ${w} ${r0} L${w} ${r1} C${c} ${r1} ${c} ${l1} 0 ${l1} Z`
}

/**
 * The ribbons that can be seen in a gutter `width` by `height`, with each
 * side scrolled to the offset given. A ribbon that is wholly above or below
 * the gutter is left out.
 */
export function visibleRibbons(
  blocks: readonly RibbonBlock[],
  edges: readonly BlockEdges[],
  scroll: ScrollAnchor,
  width: number,
  height: number,
): Ribbon[] {
  const out: Ribbon[] = []
  edges.forEach((edge, index) => {
    const corners: RibbonCorners = {
      leftTop: edge.originalTop - scroll.original,
      leftBottom: edge.originalBottom - scroll.original,
      rightTop: edge.modifiedTop - scroll.modified,
      rightBottom: edge.modifiedBottom - scroll.modified,
    }
    if (Math.max(corners.leftBottom, corners.rightBottom) < 0) return
    if (Math.min(corners.leftTop, corners.rightTop) > height) return
    out.push({ kind: blocks[index].kind, block: index, d: ribbonPath(corners, width) })
  })
  return out
}

/**
 * A change that has no lines on one side, marked on that side by a line where
 * its lines would go. `y` is in pixels from the top of that side's editor.
 * The line is in the other side's colour, because it stands for the other
 * side's lines.
 */
export type Gap = { side: DiffSide; kind: 'removed' | 'added'; y: number }

/** The gap lines that can be seen in editors `height` tall, scrolled as given. */
export function visibleGaps(
  blocks: readonly RibbonBlock[],
  edges: readonly BlockEdges[],
  scroll: ScrollAnchor,
  height: number,
): Gap[] {
  const out: Gap[] = []
  edges.forEach((edge, index) => {
    const kind = blocks[index].kind
    if (kind === 'changed') return
    const gap: Gap =
      kind === 'added'
        ? { side: 'original', kind, y: edge.originalTop - scroll.original }
        : { side: 'modified', kind, y: edge.modifiedTop - scroll.modified }
    if (gap.y >= 0 && gap.y <= height) out.push(gap)
  })
  return out
}

/* ------------------------------------------------------------------ *
 * Scroll sync
 * ------------------------------------------------------------------ */

/** The part of an editor that scroll sync drives. Monaco's code editor fits it. */
export type ScrollablePane = {
  getScrollTop(): number
  setScrollTop(value: number): void
  setScrollLeft(value: number): void
  onDidScrollChange(
    listener: (event: {
      scrollTop: number
      scrollLeft: number
      scrollTopChanged: boolean
      scrollLeftChanged: boolean
    }) => void,
  ): { dispose(): void }
}

/**
 * Keeps two panes level. Whichever pane a person scrolls leads, and the other
 * follows through `mapScroll`. The follower's own scroll event, which Monaco
 * fires while the leader is still setting it, is not treated as a lead, or
 * the two would chase each other's rounding. A scroll that moves only
 * sideways leaves the follower's vertical position alone, because mapping an
 * offset that has not moved can still move the other pane out of a change.
 * `onScrolled` runs after both panes have moved, which is when the ribbons
 * are redrawn.
 *
 * `resync` levels the panes again after the lines have moved, from the pane
 * that led last, so that the pane a person is reading stays where it is.
 */
export function syncScroll(
  panes: Record<DiffSide, ScrollablePane>,
  anchors: () => readonly ScrollAnchor[],
  onScrolled: () => void,
): { resync(): void; dispose(): void } {
  let following = false
  let lead: DiffSide = 'modified'
  const follow = (from: DiffSide, top: number | null, left: number | null): void => {
    const to: DiffSide = from === 'original' ? 'modified' : 'original'
    following = true
    try {
      if (top !== null) panes[to].setScrollTop(mapScroll(anchors(), top, from))
      if (left !== null) panes[to].setScrollLeft(left)
    } finally {
      following = false
    }
  }
  const subscriptions = (['original', 'modified'] as const).map((side) =>
    panes[side].onDidScrollChange((event) => {
      if (following) return
      if (event.scrollTopChanged || event.scrollLeftChanged) {
        lead = side
        follow(side, event.scrollTopChanged ? event.scrollTop : null, event.scrollLeftChanged ? event.scrollLeft : null)
      }
      onScrolled()
    }),
  )
  return {
    resync() {
      follow(lead, panes[lead].getScrollTop(), null)
      onScrolled()
    },
    dispose() {
      for (const subscription of subscriptions) subscription.dispose()
    },
  }
}
