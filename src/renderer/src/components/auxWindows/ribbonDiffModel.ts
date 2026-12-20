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
  // The 2px line that marks where an empty side's lines would go: below the
  // line before the gap, or above line 1 when the gap is at the top.
  removedGapBelow: 'ribbon-diff-removed-gap-below',
  removedGapAbove: 'ribbon-diff-removed-gap-above',
  addedGapBelow: 'ribbon-diff-added-gap-below',
  addedGapAbove: 'ribbon-diff-added-gap-above',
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
 * background, the words that differ get the strong one, and a change that has
 * no lines on this side gets a 2px line where they would go. The line is in
 * the other side's colour, because it stands for the other side's lines.
 */
export function sideDecorations(blocks: readonly RibbonBlock[], side: DiffSide, lineCount: number): SideDecoration[] {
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
      continue
    }
    const below = span.start > 1
    const line = below ? Math.min(span.start - 1, lineCount) : 1
    const className = removedSide
      ? below
        ? RIBBON_CLASSES.addedGapBelow
        : RIBBON_CLASSES.addedGapAbove
      : below
        ? RIBBON_CLASSES.removedGapBelow
        : RIBBON_CLASSES.removedGapAbove
    out.push({ range: lineRange(line, line), wholeLine: true, className })
  }
  return out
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
 * the bottom of each change, and the end of each file. Between two anchors
 * the lines are either unchanged, so both sides move together, or inside one
 * change, so each side moves across its own half of the change in proportion.
 */
export function scrollAnchors(edges: readonly BlockEdges[], ends: ScrollAnchor): ScrollAnchor[] {
  const anchors: ScrollAnchor[] = [{ original: 0, modified: 0 }]
  for (const edge of edges) {
    anchors.push({ original: edge.originalTop, modified: edge.modifiedTop })
    anchors.push({ original: edge.originalBottom, modified: edge.modifiedBottom })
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
  for (let i = anchors.length - 2; i >= 0; i--) {
    const a = anchors[i]
    const b = anchors[i + 1]
    if (offset < a[from] || offset > b[from]) continue
    const span = b[from] - a[from]
    if (span === 0) return b[to]
    return a[to] + ((offset - a[from]) * (b[to] - a[to])) / span
  }
  const last = anchors[anchors.length - 1]
  return last[to] + (offset - last[from])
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
 * the two would chase each other's rounding. `onScrolled` runs after both
 * panes have moved, which is when the ribbons are redrawn.
 */
export function syncScroll(
  panes: Record<DiffSide, ScrollablePane>,
  anchors: () => readonly ScrollAnchor[],
  onScrolled: () => void,
): { resync(from?: DiffSide): void; dispose(): void } {
  let following = false
  const follow = (from: DiffSide, top: number, left: number | null): void => {
    const to: DiffSide = from === 'original' ? 'modified' : 'original'
    following = true
    try {
      panes[to].setScrollTop(mapScroll(anchors(), top, from))
      if (left !== null) panes[to].setScrollLeft(left)
    } finally {
      following = false
    }
  }
  const subscriptions = (['original', 'modified'] as const).map((side) =>
    panes[side].onDidScrollChange((event) => {
      if (following) return
      if (event.scrollTopChanged || event.scrollLeftChanged) {
        follow(side, event.scrollTop, event.scrollLeftChanged ? event.scrollLeft : null)
      }
      onScrolled()
    }),
  )
  return {
    resync(from: DiffSide = 'modified') {
      follow(from, panes[from].getScrollTop(), null)
      onScrolled()
    },
    dispose() {
      for (const subscription of subscriptions) subscription.dispose()
    },
  }
}
