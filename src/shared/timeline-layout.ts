import type { TimelineItemData } from '../../packages/extension-sdk/src/components/catalog'

// Where each item of a Timeline goes, worked out from the items alone: as one
// list with its branches indented, or as a graph with its branches in columns.
// The window and the phone both draw from this, so they cannot disagree about
// which items belong together. Nothing here measures anything.
//
// The items come from an extension, so nothing about them is trusted: an item
// whose branch does not exist, or whose branch holds itself, is drawn on the
// main line, and of two items with one key only the first is drawn.

/** A line of work: the main line, or a branch, named by the key of its header. */
type LineKey = string | null
const MAIN = null

/** The deepest that a list indents. A branch below it keeps the last indent, so that its titles keep their room. */
export const TIMELINE_MAX_INDENT = 4
/** The most columns that a graph has. A timeline with more work side by side than this is a list. */
export const TIMELINE_MAX_COLUMNS = 16

/** How one stretch of a line is drawn: `line` is whole, `dashed` belongs to work that was abandoned. */
export type TimelineStroke = 'none' | 'line' | 'dashed'

export type TimelineEntry = {
  item: TimelineItemData
  /** Its place among the items that were given, which names it without its key. */
  index: number
  /** The header that it sits under, for the keyboard and a screen reader; null on the main line. */
  parent: string | null
  /** How many headers it sits under. */
  depth: number
  /** A branch header with items under it: it folds. */
  folds: boolean
  open: boolean
  /** The line that it stands on. A header stands on its own branch. */
  line: LineKey
  /** A dead end beside its line rather than a step on it: the line goes on past it. */
  aside: boolean
}

export type TimelineModel = {
  /** The items, each key once, in the order given. */
  items: readonly TimelineItemData[]
  parents: ReadonlyMap<string, LineKey>
  children: ReadonlyMap<LineKey, readonly number[]>
  /** The last place among the items that a branch or anything in it takes. */
  lastIndex: readonly number[]
  /** Whether a branch, or anything in it, has not finished. */
  unfinished: readonly boolean[]
  /** When a branch ended: its own end, or else the last end of anything in it. */
  endedAt: readonly (number | undefined)[]
  hasBranches: boolean
}

/**
 * Whether anything goes under an item's title. Its glyph and its time alone do
 * not: they stand on the title's own line.
 */
export function timelineSaysMore(item: TimelineItemData): boolean {
  return item.state === 'failed' || Boolean(item.description || item.added || item.removed)
}

const live = (item: TimelineItemData): boolean => item.state === 'running' || item.state === 'pending'

/** Which items belong to which branch, with whatever is wrong in the data put right. */
export function timelineModel(given: readonly TimelineItemData[]): TimelineModel {
  const byKey = new Map<string, TimelineItemData>()
  for (const item of given) if (!byKey.has(item.key)) byKey.set(item.key, item)
  const items = [...byKey.values()]

  const parents = new Map<string, LineKey>()
  for (const item of items) {
    const branch = item.branch === undefined ? undefined : byKey.get(item.branch)
    parents.set(item.key, branch?.kind === 'branch' && branch !== item ? branch.key : MAIN)
  }
  // Branches that hold each other: the one where the walk comes round again goes on the main line.
  const settled = new Set<string>()
  for (const item of items) {
    const walked = new Set<string>()
    let at: LineKey = item.key
    while (at !== MAIN && !settled.has(at)) {
      if (walked.has(at)) {
        parents.set(at, MAIN)
        break
      }
      walked.add(at)
      at = parents.get(at) ?? MAIN
    }
    for (const key of walked) settled.add(key)
  }

  const children = new Map<LineKey, number[]>()
  items.forEach((item, index) => {
    const parent = parents.get(item.key) ?? MAIN
    const level = children.get(parent)
    if (level) level.push(index)
    else children.set(parent, [index])
  })

  const lastIndex = items.map((_, index) => index)
  const unfinished = items.map(live)
  const endedAt = items.map((item) => item.endedAt)
  // Walked from the leaves up, so that each branch hears from all that it holds.
  const order = walk(items, children, () => true)
  const places = new Map(items.map((item, index) => [item.key, index]))
  for (let at = order.length - 1; at >= 0; at--) {
    const { index, parent } = order[at]!
    if (parent === MAIN) continue
    const over = places.get(parent)!
    lastIndex[over] = Math.max(lastIndex[over]!, lastIndex[index]!)
    unfinished[over] = unfinished[over]! || unfinished[index]!
    const end = endedAt[index]
    if (items[over]!.endedAt === undefined && end !== undefined)
      endedAt[over] = Math.max(endedAt[over] ?? Number.NEGATIVE_INFINITY, end)
  }
  return {
    items,
    parents,
    children,
    lastIndex,
    unfinished,
    endedAt,
    hasBranches: items.some((item) => item.kind === 'branch'),
  }
}

type Walked = { index: number; parent: LineKey; depth: number }

/** Every item under its header, in reading order, by a stack of its own: a deep nest cannot run out of call stack. */
function walk(
  items: readonly TimelineItemData[],
  children: ReadonlyMap<LineKey, readonly number[]>,
  opens: (item: TimelineItemData) => boolean,
): Walked[] {
  const out: Walked[] = []
  const stack: { level: readonly number[]; at: number; parent: LineKey }[] = [
    { level: children.get(MAIN) ?? [], at: 0, parent: MAIN },
  ]
  for (let top = stack.at(-1); top; top = stack.at(-1)) {
    const index = top.level[top.at++]
    if (index === undefined) {
      stack.pop()
      continue
    }
    out.push({ index, parent: top.parent, depth: stack.length - 1 })
    const item = items[index]!
    const under = item.kind === 'branch' && opens(item) ? children.get(item.key) : undefined
    if (under) stack.push({ level: under, at: 0, parent: item.key })
  }
  return out
}

/** The items that show, each branch's kept together under its header: the list's order, and the keyboard's in both layouts. */
export function timelineEntries(model: TimelineModel, folded: ReadonlySet<string>): TimelineEntry[] {
  const abandoned = new Set(
    model.items.filter((item) => item.kind === 'branch' && item.state === 'abandoned').map((item) => item.key),
  )
  return walk(model.items, model.children, (item) => !folded.has(item.key)).map(({ index, parent, depth }) => {
    const item = model.items[index]!
    const header = item.kind === 'branch'
    const folds = header && (model.children.get(item.key)?.length ?? 0) > 0
    return {
      item,
      index,
      parent,
      depth,
      folds,
      open: folds && !folded.has(item.key),
      line: header ? item.key : parent,
      // In a branch that was abandoned as a whole, every step is on the way to the dead end.
      aside: !header && item.state === 'abandoned' && (parent === MAIN || !abandoned.has(parent)),
    }
  })
}

/** The branch headers from the main line down to an item, for unfolding what hides it. */
export function timelineAncestors(model: TimelineModel, key: string): string[] {
  const out: string[] = []
  for (let at = model.parents.get(key) ?? MAIN; at !== MAIN; at = model.parents.get(at) ?? MAIN) out.push(at)
  return out
}

/** What stays folded once an item is to be shown: whatever hid it opens. The same set when nothing did. */
export function timelineFoldedAround(
  model: TimelineModel,
  folded: ReadonlySet<string>,
  key: string,
): ReadonlySet<string> {
  const hiding = new Set(timelineAncestors(model, key).filter((over) => folded.has(over)))
  return hiding.size === 0 ? folded : new Set([...folded].filter((over) => !hiding.has(over)))
}

/** Whether a line was abandoned as a whole. */
function lineStroke(entries: ReadonlyMap<string, TimelineEntry>, line: LineKey): TimelineStroke {
  return line !== MAIN && entries.get(line)?.item.state === 'abandoned' ? 'dashed' : 'line'
}

// ── The list ────────────────────────────────────────────────────────────────

export type TimelineListRow = {
  entry: TimelineEntry
  /** How far its card is set in. */
  indent: number
  /** The lines that run past it on their way to a later item, by their indent. Always `indent` of them. */
  rails: TimelineStroke[]
  /** The stretch from the item before it on its own line. */
  above: TimelineStroke
  /** The bend from the line that it leaves, one indent out. */
  bend: TimelineStroke
}

export function timelineList(entries: readonly TimelineEntry[]): TimelineListRow[] {
  const headers = new Map(
    entries.filter((entry) => entry.item.kind === 'branch').map((entry) => [entry.item.key, entry]),
  )
  /** The lines that something below still hangs from. */
  const wanted = new Set<LineKey>()
  /** The lines from the main one to each line, which its rows share. */
  const paths = new Map<LineKey, LineKey[]>([[MAIN, [MAIN]]])
  for (const entry of entries)
    if (entry.item.kind === 'branch')
      paths.set(
        entry.line,
        // Only the lines that the list can indent for: a deeper one is drawn at the last indent.
        [...paths.get(entry.parent)!, entry.line].slice(0, TIMELINE_MAX_INDENT + 1),
      )
  const first = new Map<LineKey, number>()
  entries.forEach((entry, at) => {
    if (!entry.aside && !first.has(entry.line)) first.set(entry.line, at)
  })
  const rows: TimelineListRow[] = []
  for (let at = entries.length - 1; at >= 0; at--) {
    const entry = entries[at]!
    const header = entry.item.kind === 'branch'
    const from = header ? entry.parent : entry.line
    const level = header ? entry.depth + 1 : entry.depth + (entry.aside ? 1 : 0)
    const indent = Math.min(level, TIMELINE_MAX_INDENT)
    const path = paths.get(from)!
    const rails: TimelineStroke[] = Array.from({ length: indent }, (_, step) => {
      const line = path[step]
      if (line === undefined || !wanted.has(line)) return 'none'
      // A branch that comes before every step of the main line has no line beside it yet.
      return (first.get(line) ?? Number.POSITIVE_INFINITY) < at ? lineStroke(headers, line) : 'none'
    })
    const leaves = header || entry.aside
    // At the last indent there is no room for a bend, so the line comes straight down.
    const bends = leaves && indent === level
    const stroke = entry.item.state === 'abandoned' ? 'dashed' : 'line'
    rows.push({
      entry,
      indent,
      rails,
      above: leaves
        ? bends
          ? 'none'
          : stroke
        : first.get(entry.line) === at
          ? 'none'
          : lineStroke(headers, entry.line),
      // The first item of all hangs from nothing.
      bend: bends && (first.get(from) ?? Number.POSITIVE_INFINITY) < at ? stroke : 'none',
    })
    wanted.add(from)
  }
  return rows.reverse()
}

// ── The graph ───────────────────────────────────────────────────────────────

/** A line that crosses from one column to another in the gap above a row. `main` is a dead end of the main line. */
export type TimelineCrossing = {
  from: number
  to: number
  kind: 'leave' | 'return'
  stroke: TimelineStroke
  main: boolean
}

export type TimelineCell = {
  entry: TimelineEntry | null
  /** Its line through the gap above the row. */
  above: TimelineStroke
  /** Its line down the row itself: below the card, or in place of one. */
  through: TimelineStroke
}

export type TimelineGraphRow = { cells: TimelineCell[]; crossings: TimelineCrossing[] }
export type TimelineGraph = { columns: number; rows: TimelineGraphRow[] }

/**
 * The items in columns: the main line in the first, each branch in one of its
 * own to the right of the line that it left. An item stands below everything
 * that it came after, which is the item before it on its line, the work that
 * came back to it, and anything that had ended before it started. So items
 * that share a row are items that ran at the same time, as far as the data
 * says. Null when the work side by side is wider than a graph can be.
 */
export function timelineGraph(model: TimelineModel, entries: readonly TimelineEntry[]): TimelineGraph | null {
  if (entries.length === 0) return { columns: 1, rows: [] }
  const byKey = new Map(entries.map((entry) => [entry.item.key, entry]))

  // The steps of each line, without its dead ends: what a branch leaves from, and comes back to.
  const steps = new Map<LineKey, TimelineEntry[]>()
  for (const entry of entries) {
    if (entry.aside) continue
    const line = steps.get(entry.line)
    if (line) line.push(entry)
    else steps.set(entry.line, [entry])
  }

  // Where each finished branch comes back: the first step of its parent's line after all that it holds.
  const returns = new Map<string, TimelineEntry>()
  const comingBack = new Map<string, string[]>()
  for (const entry of entries) {
    if (entry.item.kind !== 'branch' || entry.item.state === 'abandoned' || model.unfinished[entry.index]) continue
    const ended = model.endedAt[entry.index]
    const last = model.lastIndex[entry.index]!
    const line = steps.get(entry.parent) ?? []
    let low = 0
    for (let high = line.length; low < high;) {
      const middle = (low + high) >> 1
      if (line[middle]!.index > last) high = middle
      else low = middle + 1
    }
    const back = line
      .slice(low)
      .find(({ item }) => ended === undefined || item.startedAt === undefined || item.startedAt >= ended)
    if (!back) continue
    returns.set(entry.item.key, back)
    const others = comingBack.get(back.item.key)
    if (others) others.push(entry.item.key)
    else comingBack.set(back.item.key, [entry.item.key])
  }

  // In the order given, but never before the header that an item sits under.
  const due = new Map<string, number>()
  for (const entry of entries)
    due.set(entry.item.key, Math.max(entry.index, entry.parent === null ? 0 : due.get(entry.parent)!))
  const order = entries
    .map((entry, at) => ({ entry, at, due: due.get(entry.item.key)! }))
    .sort((a, b) => a.due - b.due || a.at - b.at)

  const rowOf = new Map<string, number>()
  /** The row of the last item on each line, and of the last step that a branch can leave from. */
  const lastRow = new Map<LineKey, number>()
  const lastStep = new Map<LineKey, number>()
  /** The lowest row that a branch and all that it holds reach. */
  const reach = new Map<string, number>()
  const leaves = new Map<string, number>()
  const ended = endedBefore()
  let count = 0
  for (const { entry } of order) {
    const { item, line, parent } = entry
    let row = 0
    if (item.kind === 'branch') {
      const from = lastStep.get(parent)
      if (from !== undefined) {
        leaves.set(item.key, from)
        row = from + 1
      }
    } else {
      const from = lastStep.get(line)
      if (entry.aside && from !== undefined) leaves.set(item.key, from)
      row = (lastRow.get(line) ?? -1) + 1
    }
    for (const branch of comingBack.get(item.key) ?? []) row = Math.max(row, (reach.get(branch) ?? -1) + 1)
    if (item.startedAt !== undefined) row = Math.max(row, ended.lowestBy(item.startedAt) + 1)
    rowOf.set(item.key, row)
    lastRow.set(line, Math.max(lastRow.get(line) ?? 0, row))
    if (!entry.aside) lastStep.set(line, row)
    for (let over = item.kind === 'branch' ? item.key : parent; over !== null; over = byKey.get(over)!.parent) {
      if ((reach.get(over) ?? -1) >= row) break
      reach.set(over, row)
    }
    if (item.endedAt !== undefined) ended.add(item.endedAt, row)
    count = Math.max(count, row + 1)
  }

  // How far down each line is drawn: to its last item, to whatever leaves it, and to where it comes back.
  const until = new Map<LineKey, number>()
  const extend = (line: LineKey, row: number) => until.set(line, Math.max(until.get(line) ?? 0, row))
  for (const entry of entries) {
    const row = rowOf.get(entry.item.key)!
    if (!entry.aside) extend(entry.line, row)
    if (leaves.has(entry.item.key)) extend(entry.item.kind === 'branch' ? entry.parent : entry.line, row)
  }
  for (const [branch, back] of returns) extend(branch, rowOf.get(back.item.key)!)

  // Each branch, and each dead end, takes the first column to the right of its line that is free for as long as it lasts.
  const columnOf = new Map<LineKey, number>([[MAIN, 0]])
  const asideColumn = new Map<string, number>()
  const busy: number[] = [Number.POSITIVE_INFINITY]
  const placed = entries
    .filter((entry) => entry.aside || entry.item.kind === 'branch')
    .map((entry, at) => ({ entry, at, row: rowOf.get(entry.item.key)! }))
    .sort((a, b) => a.row - b.row || a.at - b.at)
  for (const { entry, row } of placed) {
    let column = (columnOf.get(entry.aside ? entry.line : entry.parent) ?? 0) + 1
    while (column < busy.length && busy[column]! >= row) column++
    if (column >= TIMELINE_MAX_COLUMNS) return null
    while (busy.length <= column) busy.push(-1)
    busy[column] = entry.aside ? row : until.get(entry.line)!
    if (entry.aside) asideColumn.set(entry.item.key, column)
    else columnOf.set(entry.line, column)
  }

  const columns = busy.length
  const rows: TimelineGraphRow[] = Array.from({ length: count }, () => ({
    cells: Array.from({ length: columns }, () => ({ entry: null, above: 'none', through: 'none' })),
    crossings: [],
  }))
  for (const entry of entries) {
    const column = entry.aside ? asideColumn.get(entry.item.key)! : columnOf.get(entry.line)!
    rows[rowOf.get(entry.item.key)!]!.cells[column]!.entry = entry
  }
  for (const [line, last] of until) {
    const own = steps.get(line)
    if (!own) continue
    const column = columnOf.get(line)!
    const stroke = lineStroke(byKey, line)
    const start = rowOf.get(own[0]!.item.key)!
    const lastOwn = rowOf.get(own.at(-1)!.item.key)!
    for (let row = start; row < last; row++) rows[row]!.cells[column]!.through = stroke
    for (let row = start + 1; row <= last; row++) {
      // The last stretch of a line that only leads to a crossing is the crossing's own.
      if (row === last && last > lastOwn) break
      rows[row]!.cells[column]!.above = stroke
    }
  }
  for (const entry of entries) {
    if (!leaves.has(entry.item.key)) continue
    const header = entry.item.kind === 'branch'
    rows[rowOf.get(entry.item.key)!]!.crossings.push({
      from: columnOf.get(header ? entry.parent : entry.line)!,
      to: header ? columnOf.get(entry.line)! : asideColumn.get(entry.item.key)!,
      kind: 'leave',
      stroke: entry.item.state === 'abandoned' ? 'dashed' : 'line',
      main: entry.aside && entry.line === MAIN,
    })
  }
  for (const [branch, back] of returns)
    rows[rowOf.get(back.item.key)!]!.crossings.push({
      from: columnOf.get(branch)!,
      to: columnOf.get(back.line)!,
      kind: 'return',
      stroke: 'line',
      main: false,
    })
  return { columns, rows }
}

/** The lowest row among the items that had ended by a moment, with the ends kept in order. */
function endedBefore(): { add(end: number, row: number): void; lowestBy(moment: number): number } {
  const ends: number[] = []
  /** The lowest row up to and including each end. */
  const lowest: number[] = []
  const after = (moment: number): number => {
    let low = 0
    for (let high = ends.length; low < high;) {
      const middle = (low + high) >> 1
      if (ends[middle]! > moment) high = middle
      else low = middle + 1
    }
    return low
  }
  return {
    add(end, row) {
      const at = after(end)
      ends.splice(at, 0, end)
      lowest.splice(at, 0, Math.max(row, lowest[at - 1] ?? -1))
      for (let next = at + 1; next < lowest.length && lowest[next]! < row; next++) lowest[next] = row
    },
    lowestBy: (moment) => lowest[after(moment) - 1] ?? -1,
  }
}
