import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react'

import type { TIMELINE_LAYOUTS, TimelineItemData } from '../../../../../packages/extension-sdk/src/components/catalog'
import { copy } from '../../../../shared/copy'
import {
  timelineEntries,
  timelineFoldedAround,
  timelineGraph,
  timelineList,
  timelineModel,
  timelineSaysMore,
  type TimelineCrossing,
  type TimelineEntry,
  type TimelineGraphRow,
  type TimelineListRow,
  type TimelineStroke,
} from '../../../../shared/timeline-layout'
import { formatElapsedMs, LiveElapsed } from '../panels/agentChat/liveElapsed'
import { IconButton } from './Buttons'
import { DiffStatPill } from './DiffStatPill'
import { LifecycleGlyph } from './LifecycleGlyph'
import { WorkingMark } from './WorkingMark'

// Timeline — what was done, in order, with side lines of work that branch off
// and come back (design-system/components/timeline). Where each item goes is
// worked out in src/shared/timeline-layout.ts, which the phone reads too.
//
// Every row draws its own piece of the lines, in CSS, from what the layout
// says about that row alone. So no line is measured, and a long timeline stays
// cheap: a row far from the view is skipped by the browser
// (`content-visibility`), and a row that has not changed is not drawn again.

const words = copy.ui.timeline

export type TimelineLayout = (typeof TIMELINE_LAYOUTS)[number]

/** A graph's column: at least so wide to be read, and never wider than a short sentence needs. */
const COLUMN_MIN = 200
const COLUMN_MAX = 280
const COLUMN_GAP = 20
/** Room that a graph keeps once it is drawn, so that a scrollbar coming and going cannot flip the layout for ever. */
const LAYOUT_SLACK = 20
/** The list's indent, and where a line stands within it. */
const INDENT = 24
const RAIL = 12
/** The gap above a row, which the lines cross. */
const LIST_GAP = 12
const GRAPH_GAP = 28
const LINE = 1.5
const BEND = 8
/** Within this many pixels of the end, the person is reading the end. */
const END_REACH = 24
/** An end that is less than this far below the view is in it: a scroll's place is rounded. */
const IN_VIEW = 1

const graphWidth = (columns: number, column: number): number => columns * column + (columns - 1) * COLUMN_GAP

/** How wide a graph's columns are in the room there is. */
export function timelineColumnWidth(columns: number, room: number): number {
  const share = Math.floor((room - (columns - 1) * COLUMN_GAP) / columns)
  return Math.max(COLUMN_MIN, Math.min(COLUMN_MAX, share))
}

/** Whether `auto` draws the graph: something branches, and every column has room to be read. */
export function timelineFitsGraph(columns: number, room: number): boolean {
  return columns > 1 && room >= graphWidth(columns, COLUMN_MIN)
}

export function Timeline({
  label,
  items,
  selected,
  onSelect,
  layout = 'auto',
  follow = false,
  maxHeight,
  renderIcon,
}: {
  label: string
  items: readonly TimelineItemData[]
  /** The key of the selected item, or an empty string. */
  selected: string
  onSelect: (key: string) => void
  layout?: TimelineLayout
  /** Opens at its newest item, where it stays as items arrive until the person scrolls away. */
  follow?: boolean
  /** Its own scroll, in pixels. Without one it is as tall as its items, in the scroll around it. */
  maxHeight?: number
  /** The glyph for an item's `icon`. */
  renderIcon: (name: string) => ReactNode
}): JSX.Element {
  const id = useId()
  const container = useRef<HTMLDivElement | null>(null)
  const [room, setRoom] = useState(0)
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const [cursorKey, setCursorKey] = useState<string | null>(null)

  useLayoutEffect(() => {
    const element = container.current
    if (!element) return undefined
    setRoom(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setRoom(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const model = useMemo(() => timelineModel(items), [items])
  const entries = useMemo(() => timelineEntries(model, folded), [model, folded])
  const wasGraph = useRef(false)
  const graph = useMemo(
    () => (layout === 'graph' || (layout === 'auto' && model.hasBranches) ? timelineGraph(model, entries) : null),
    [layout, model, entries],
  )
  const asGraph =
    graph !== null &&
    (layout === 'graph' || timelineFitsGraph(graph.columns, room + (wasGraph.current ? LAYOUT_SLACK : 0)))
  useEffect(() => {
    wasGraph.current = asGraph
  }, [asGraph])
  // The graph's rows hold items of several branches, so its elements stand in another order than the keyboard's.
  // This gives a screen reader the keyboard's order, each branch together under its header.
  const readingOrder = useMemo(
    () => (asGraph ? entries.map((entry) => `${id}-${entry.index}`).join(' ') : undefined),
    [asGraph, entries, id],
  )
  const list = useMemo(() => (asGraph ? null : timelineList(entries)), [asGraph, entries])

  const at = entries.findIndex((entry) => entry.item.key === (cursorKey ?? selected))
  const cursor = entries[Math.max(0, at)]

  // What a selection from outside hides behind is opened before it is shown.
  const [shown, setShown] = useState(selected)
  if (shown !== selected) {
    setShown(selected)
    // Clearing the selection leaves the person where they are, and the keyboard with them.
    setCursorKey(selected === '' ? (cursorKey ?? shown) : null)
    setFolded(timelineFoldedAround(model, folded, selected))
  }

  const letEndGo = useKeepEnd(container, maxHeight !== undefined, items, follow)
  useReveal(container, at < 0 ? undefined : cursor?.index, selected, cursorKey ?? selected)

  const fold = (key: string, open: boolean) => {
    // The person is looking at the header that they pressed, not at the end.
    letEndGo()
    setFolded((now) => {
      const next = new Set(now)
      if (open) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element
    const index = target.closest<HTMLElement>('[data-timeline-item]')?.dataset.timelineItem
    const entry = index === undefined ? undefined : entries.find((each) => each.index === Number(index))
    if (!entry) return
    setCursorKey(entry.item.key)
    if (entry.folds && target.closest('[data-timeline-fold]')) fold(entry.item.key, !entry.open)
    else onSelect(entry.item.key)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!cursor || event.metaKey || event.ctrlKey || event.altKey) return
    const here = entries.indexOf(cursor)
    const move = (to: number) => {
      const next = entries[Math.max(0, Math.min(entries.length - 1, to))]
      if (next) setCursorKey(next.item.key)
    }
    if (event.key === 'ArrowDown') move(here + 1)
    else if (event.key === 'ArrowUp') move(here - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(entries.length - 1)
    else if (event.key === 'ArrowRight') {
      if (cursor.folds && !cursor.open) fold(cursor.item.key, true)
      else if (cursor.open) move(here + 1)
    } else if (event.key === 'ArrowLeft') {
      if (cursor.open) fold(cursor.item.key, false)
      else if (cursor.parent !== null) move(entries.findIndex((entry) => entry.item.key === cursor.parent))
    } else if (event.key === ' ' || event.key === 'Enter') onSelect(cursor.item.key)
    else return
    event.preventDefault()
  }

  const face = (entry: TimelineEntry) => ({
    entry,
    id: `${id}-${entry.index}`,
    selected: entry.item.key === selected,
    cursor: entry === cursor,
    renderIcon,
  })
  const column = asGraph ? timelineColumnWidth(graph.columns, room) : 0
  const overflows = asGraph && room > 0 && graphWidth(graph.columns, column) > room
  return (
    <div
      ref={container}
      role="tree"
      aria-label={label}
      aria-owns={readingOrder || undefined}
      tabIndex={entries.length > 0 ? 0 : undefined}
      aria-activedescendant={cursor ? `${id}-${cursor.index}` : undefined}
      onClick={onClick}
      onKeyDown={onKeyDown}
      data-timeline={asGraph ? 'graph' : 'list'}
      // The item at the cursor wears the focus ring, since the whole of a long timeline is rarely in view.
      className={`group/timeline min-w-0 outline-none ${maxHeight ? 'overflow-auto' : overflows ? 'overflow-x-auto' : ''}`}
      style={
        { ...(maxHeight ? { maxHeight } : {}), ...(asGraph ? { [COLUMN_VAR]: `${column}px` } : {}) } as CSSProperties
      }
    >
      <div role="none" className={asGraph ? 'w-max' : 'max-w-[640px]'}>
        {asGraph
          ? graph.rows.map((row, index) => (
              <GraphRow
                key={rowKey(row, index)}
                row={row}
                first={index === 0}
                cells={row.cells.map((cell) => (cell.entry ? face(cell.entry) : null))}
              />
            ))
          : list!.map((row, index) => (
              <ListRow key={row.entry.item.key} row={row} first={index === 0} {...face(row.entry)} />
            ))}
      </div>
    </div>
  )
}

// ── Scrolling ───────────────────────────────────────────────────────────────

/** What scrolls the timeline: itself when it has a height, else the nearest scroll around it. */
function scrollerOf(element: HTMLElement, own: boolean): HTMLElement | null {
  if (own) return element
  for (let at = element.parentElement; at; at = at.parentElement)
    if (/auto|scroll|overlay/u.test(getComputedStyle(at).overflowY)) return at
  return null
}

/** How far the timeline's end is below what shows. Negative once it is above the bottom edge. */
function belowView(element: HTMLElement, scroller: HTMLElement): number {
  if (element === scroller) return element.scrollHeight - element.scrollTop - element.clientHeight
  return element.getBoundingClientRect().bottom - (scroller.getBoundingClientRect().top + scroller.clientHeight)
}

/**
 * Keeps the end in view as items arrive, for as long as the person is at the
 * end. Someone who has scrolled up stays where they are: items arrive below,
 * and the browser holds the view still when a branch grows above it. With
 * `follow` the timeline opens as if the person had gone to the end. Returns
 * what lets go of the end, for a change that the person made. Once that change
 * is drawn, an end that is still in view is kept again: a view that did not
 * scroll says nothing of itself.
 */
function useKeepEnd(
  container: RefObject<HTMLElement | null>,
  own: boolean,
  items: unknown,
  follow: boolean,
): () => void {
  const atEnd = useRef(false)
  const keep = useRef<() => void>(() => {})
  const inView = useRef<() => boolean>(() => false)
  const frame = useRef(0)
  useLayoutEffect(() => {
    const element = container.current
    const scroller = element && scrollerOf(element, own)
    if (!element || !scroller) return undefined
    let top = scroller.scrollTop
    const read = () => {
      const was = top
      top = scroller.scrollTop
      if (scroller.clientHeight === 0) return
      if (belowView(element, scroller) <= END_REACH) atEnd.current = true
      // Only a move up leaves the end. The rows there may still grow as they are first drawn, which puts the end
      // out of reach for a moment without the person having gone anywhere.
      else if (top < was) atEnd.current = false
    }
    keep.current = () => {
      const below = belowView(element, scroller)
      if (!atEnd.current || below < IN_VIEW) return
      const last = scroller.scrollHeight - scroller.clientHeight
      const to = scroller.scrollTop + below
      // The padding under the last item comes into view with it.
      scroller.scrollTop = last - to <= END_REACH ? last : to
      top = scroller.scrollTop
    }
    inView.current = () => scroller.clientHeight > 0 && belowView(element, scroller) < IN_VIEW
    read()
    scroller.addEventListener('scroll', read, { passive: true })
    // A row changes height after it is drawn: a title takes a second line, or the panel is made narrower.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => keep.current())
    if (element.firstElementChild) observer?.observe(element.firstElementChild)
    observer?.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', read)
      observer?.disconnect()
      cancelAnimationFrame(frame.current)
      keep.current = () => {}
    }
  }, [container, own])
  useLayoutEffect(() => {
    if (follow) atEnd.current = true
  }, [follow])
  useLayoutEffect(() => keep.current(), [items, follow])
  return useCallback(() => {
    atEnd.current = false
    cancelAnimationFrame(frame.current)
    // The rows that a fold brings have their real height once a frame has drawn them.
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(() => {
        if (inView.current()) atEnd.current = true
      })
    })
  }, [])
}

/**
 * Brings the item at the cursor into view when the cursor moves or an item is
 * selected. Nothing moves when the timeline first draws, or when the selection
 * is cleared.
 */
function useReveal(
  container: RefObject<HTMLElement | null>,
  index: number | undefined,
  selected: string,
  cursor: string,
): void {
  const last = useRef({ selected, cursor })
  useLayoutEffect(() => {
    const was = last.current
    last.current = { selected, cursor }
    const moved = was.cursor !== cursor || (was.selected !== selected && selected !== '')
    if (!moved || index === undefined) return
    container.current
      ?.querySelector<HTMLElement>(`[data-timeline-item="${index}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [container, index, selected, cursor])
}

// ── Lines ───────────────────────────────────────────────────────────────────

const COLUMN_VAR = '--timeline-column'
const MAIN_INK = 'border-[color:var(--border-strong)]'
const BRANCH_INK = 'border-[color:var(--timeline-branch)] opacity-65'
const DASH = { line: 'border-solid', dashed: 'border-dashed' } as const

type Drawn = Exclude<TimelineStroke, 'none'>

function Line({
  stroke,
  main,
  edges,
  style,
}: {
  stroke: Drawn
  main: boolean
  /** The sides that are drawn, and the corner between them. */
  edges: string
  style: CSSProperties
}): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-timeline-line={stroke}
      className={`pointer-events-none absolute ${main ? MAIN_INK : BRANCH_INK} ${DASH[stroke]} ${edges}`}
      style={style}
    />
  )
}

const DOWN = 'border-l-[1.5px]'

/** The middle of a graph's column. */
const middle = (column: number): string =>
  `(${column} * (var(${COLUMN_VAR}) + ${COLUMN_GAP}px) + var(${COLUMN_VAR}) / 2)`

/** A line that leaves its column for another, or comes back: down, across the gap, and down again. */
function Crossing({ crossing }: { crossing: TimelineCrossing }): JSX.Element | null {
  const { from, to, kind, stroke, main } = crossing
  if (stroke === 'none') return null
  const half = LINE / 2
  const turn = GRAPH_GAP / 2
  const left = middle(Math.min(from, to))
  const right = middle(Math.max(from, to))
  const across = `calc(${right} - ${left} + ${LINE - BEND}px)`
  return kind === 'leave' ? (
    <>
      <Line
        stroke={stroke}
        main={main}
        edges="rounded-bl-[8px] border-b-[1.5px] border-l-[1.5px]"
        style={{ left: `calc(${left} - ${half}px)`, top: 0, width: BEND, height: turn + half }}
      />
      <Line
        stroke={stroke}
        main={main}
        edges="rounded-tr-[8px] border-t-[1.5px] border-r-[1.5px]"
        style={{ left: `calc(${left} + ${BEND - half}px)`, top: turn - half, width: across, height: turn + half }}
      />
    </>
  ) : (
    <>
      <Line
        stroke={stroke}
        main={main}
        edges="rounded-br-[8px] border-r-[1.5px] border-b-[1.5px]"
        style={{ left: `calc(${right} + ${half - BEND}px)`, top: 0, width: BEND, height: turn + half }}
      />
      <Line
        stroke={stroke}
        main={main}
        edges="rounded-tl-[8px] border-t-[1.5px] border-l-[1.5px]"
        style={{ left: `calc(${left} - ${half}px)`, top: turn - half, width: across, height: turn + half }}
      />
    </>
  )
}

// ── Rows ────────────────────────────────────────────────────────────────────

type Face = {
  entry: TimelineEntry
  id: string
  selected: boolean
  cursor: boolean
  renderIcon: (name: string) => ReactNode
}

// The browser skips a row that is far from the view, and keeps the height that it last had. A card's shadow and
// the ring around it reach a little past the row.
const ROW = 'relative [contain-intrinsic-size:auto_74px] [content-visibility:auto] [overflow-clip-margin:4px]'

/** Two items that draw the same: every render brings new objects, and most of them say what the last ones did. */
export function sameTimelineItem(a: TimelineItemData, b: TimelineItemData): boolean {
  if (a === b) return true
  const keys = Object.keys(a) as (keyof TimelineItemData)[]
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

const sameFace = (a: Face, b: Face): boolean =>
  a.id === b.id &&
  a.selected === b.selected &&
  a.cursor === b.cursor &&
  a.renderIcon === b.renderIcon &&
  a.entry.depth === b.entry.depth &&
  a.entry.folds === b.entry.folds &&
  a.entry.open === b.entry.open &&
  a.entry.aside === b.entry.aside &&
  sameTimelineItem(a.entry.item, b.entry.item)

const ListRow = memo(
  function ListRow({ row, first, ...face }: Face & { row: TimelineListRow; first: boolean }): JSX.Element {
    const { indent, rails, above, bend, entry } = row
    const header = entry.item.kind === 'branch'
    const stands = indent * INDENT + RAIL - LINE / 2
    const main = indent === 0
    const gap = first ? 0 : LIST_GAP
    // The middle of the title's first line, which the bend runs into.
    const into = gap + (header ? 12 : 20)
    return (
      <div role="none" className={ROW} style={{ paddingTop: gap, paddingInlineStart: indent * INDENT }}>
        {rails.map((stroke, step) =>
          stroke === 'none' ? null : (
            <Line
              key={step}
              stroke={stroke}
              main={step === 0}
              edges={DOWN}
              style={{ left: step * INDENT + RAIL - LINE / 2, top: 0, bottom: 0 }}
            />
          ),
        )}
        {above === 'none' ? null : (
          <Line stroke={above} main={main} edges={DOWN} style={{ left: stands, top: 0, height: gap }} />
        )}
        {bend === 'none' ? null : (
          <Line
            stroke={bend}
            main={!header && indent === 1}
            edges="rounded-bl-[8px] border-b-[1.5px] border-l-[1.5px]"
            style={{ left: stands - INDENT, top: 0, height: into + LINE / 2, width: INDENT - RAIL + (header ? 3 : 0) }}
          />
        )}
        {header && entry.open ? (
          // From under the header's chevron to the first item of its branch.
          <Line
            stroke={entry.item.state === 'abandoned' ? 'dashed' : 'line'}
            main={false}
            edges={DOWN}
            style={{ left: stands, top: gap + 22, bottom: 0 }}
          />
        ) : null}
        <Item {...face} />
      </div>
    )
  },
  (a, b) =>
    sameFace(a, b) &&
    a.first === b.first &&
    a.row.indent === b.row.indent &&
    a.row.above === b.row.above &&
    a.row.bend === b.row.bend &&
    a.row.rails.every((stroke, step) => stroke === b.row.rails[step]),
)

/** A row is known by its earliest item, so that a row which arrives above it does not take its place. */
function rowKey(row: TimelineGraphRow, index: number): string {
  let first: TimelineEntry | null = null
  for (const { entry } of row.cells) if (entry && (!first || entry.index < first.index)) first = entry
  return first ? `item-${first.item.key}` : `row-${index}`
}

const GraphRow = memo(
  function GraphRow({
    row,
    first,
    cells,
  }: {
    row: TimelineGraphRow
    first: boolean
    cells: (Face | null)[]
  }): JSX.Element {
    return (
      <div
        role="none"
        className={`${ROW} grid`}
        style={{
          paddingTop: first ? 0 : GRAPH_GAP,
          columnGap: COLUMN_GAP,
          gridTemplateColumns: `repeat(${cells.length}, var(${COLUMN_VAR}))`,
        }}
      >
        {row.cells.map(({ above, through }, column) => {
          const face = cells[column]
          return (
            <div key={column} role="none" className="relative flex min-w-0 flex-col">
              {above === 'none' ? null : (
                <Line
                  stroke={above}
                  main={column === 0}
                  edges={DOWN}
                  style={{ left: `calc(50% - ${LINE / 2}px)`, top: -GRAPH_GAP, height: GRAPH_GAP }}
                />
              )}
              {face ? <Item {...face} centred /> : null}
              {through === 'none' ? null : (
                <span role="none" className="relative min-h-0 flex-1">
                  <Line
                    stroke={through}
                    main={column === 0}
                    edges={DOWN}
                    style={{ left: `calc(50% - ${LINE / 2}px)`, top: 0, bottom: 0 }}
                  />
                </span>
              )}
            </div>
          )
        })}
        {row.crossings.map((crossing) => (
          <Crossing key={`${crossing.kind}-${crossing.from}-${crossing.to}`} crossing={crossing} />
        ))}
      </div>
    )
  },
  (a, b) =>
    a.first === b.first &&
    a.cells.length === b.cells.length &&
    a.cells.every((face, column) => {
      const other = b.cells[column]
      return face && other ? sameFace(face, other) : !face && !other
    }) &&
    a.row.cells.every((cell, column) => {
      const other = b.row.cells[column]!
      return cell.above === other.above && cell.through === other.through
    }) &&
    a.row.crossings.length === b.row.crossings.length &&
    a.row.crossings.every((crossing, index) => {
      const other = b.row.crossings[index]!
      return (
        crossing.from === other.from &&
        crossing.to === other.to &&
        crossing.kind === other.kind &&
        crossing.stroke === other.stroke
      )
    }),
)

/** The ground of an item, by what it is. A branch header has none: it is the head of its line. */
function groundOf(item: TimelineItemData, selected: boolean): string {
  if (item.kind === 'branch')
    return `rounded-sm px-1.5 py-0.5 ${selected ? 'bg-[color:var(--bg-selected)]' : 'hover:bg-[color:var(--bg-hover)]'}`
  const card = 'rounded-md border px-3 py-2.5'
  if (selected)
    return `${card} border-[color:var(--border-strong)] bg-[color:var(--bg-selected)] ring-2 ring-inset ring-[color:var(--selection-edge)] ${item.state === 'abandoned' ? 'border-dashed' : ''}`
  if (item.kind === 'note')
    return `${card} border-transparent bg-[color:var(--sem-color-bg-well)] hover:bg-[color:var(--bg-hover)]`
  if (item.state === 'abandoned')
    return `${card} border-dashed border-[color:var(--border-strong)] hover:bg-[color:var(--bg-hover)]`
  return `${card} control-lift border-[color:var(--border-default)] bg-[color:var(--composer-surface)] hover:border-[color:var(--border-strong)] hover:bg-[color:var(--composer-surface-hover)]`
}

function titleInk(item: TimelineItemData): string {
  if (item.state === 'abandoned') return 'text-[color:var(--text-muted)] line-through'
  if (item.kind === 'branch') return 'text-[color:var(--timeline-branch)]'
  if (item.state === 'pending') return 'text-[color:var(--text-muted)]'
  return 'text-[color:var(--text-strong)]'
}

/**
 * One item: its title, and under it the quiet line of what was done, what
 * changed and how long it took. A time alone makes no line: it stands at the
 * right of the title.
 */
function Item({
  entry,
  id,
  selected,
  cursor,
  renderIcon,
  centred = false,
}: Face & {
  /** A header stands in the middle of its column, where its line runs into it. */
  centred?: boolean
}): JSX.Element {
  const { item, folds, open } = entry
  const header = item.kind === 'branch'
  const { state, description, startedAt, endedAt } = item
  const added = item.added ?? 0
  const removed = item.removed ?? 0
  const took =
    startedAt === undefined ? null : endedAt !== undefined ? (
      formatElapsedMs(endedAt - startedAt)
    ) : state === 'running' ? (
      <LiveElapsed startedAt={startedAt} />
    ) : null
  // How it stands takes the place of its glyph: one mark, not two.
  const mark =
    state === 'running' ? (
      <WorkingMark label={words.state.running} className="shrink-0" />
    ) : state === 'failed' ? (
      <LifecycleGlyph state="failed" className="icon-sm shrink-0" />
    ) : state === 'pending' ? (
      <LifecycleGlyph state="todo" label={words.state.pending} className="icon-sm shrink-0" />
    ) : item.icon ? (
      renderIcon(item.icon)
    ) : null
  const changed = added > 0 || removed > 0
  const says = timelineSaysMore(item)
  // A header's time is always on its title's line, and so is any other that would have a line to itself.
  const elapsed = took === null ? null : <span className="ml-auto shrink-0 tabular-nums">{took}</span>
  const beside = header || !says
  return (
    <div
      id={id}
      role="treeitem"
      data-timeline-item={entry.index}
      data-timeline-state={state}
      aria-level={entry.depth + 1}
      aria-selected={selected}
      aria-expanded={folds ? open : undefined}
      className={`flex min-w-0 cursor-pointer items-start gap-1.5 text-left ${groundOf(item, selected)} ${
        // In the list a header's time ends where the cards' times do.
        header ? (centred ? 'max-w-full self-center' : 'pr-3') : ''
      } ${cursor ? 'group-focus-visible/timeline:focus-ring-inset' : ''}`}
    >
      {folds ? (
        <IconButton
          size="xs"
          tabIndex={-1}
          data-timeline-fold=""
          aria-label={open ? words.collapse(item.title) : words.expand(item.title)}
          className="-mx-1.5 -my-0.5 shrink-0"
        >
          <svg
            viewBox="0 0 12 12"
            aria-hidden="true"
            className={`icon-xs transition-transform ${open ? 'rotate-90' : ''}`}
            fill="none"
          >
            <path
              d="M4.25 2.5 7.75 6l-3.5 3.5"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </IconButton>
      ) : null}
      {beside && mark ? (
        <span
          className={`flex h-5 shrink-0 items-center ${
            state === 'abandoned' || !header ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--timeline-branch)]'
          }`}
        >
          {mark}
        </span>
      ) : null}
      {/* What is under the title starts where the title does, so a header's line passes clear of it. */}
      <span className="flex min-w-0 grow flex-col gap-1">
        <span className="flex min-w-0 items-start gap-1.5">
          <span
            className={`line-clamp-2 min-w-0 text-body font-medium leading-5 [overflow-wrap:anywhere] ${titleInk(item)}`}
          >
            {item.title}
          </span>
          {state === 'done' || state === 'abandoned' ? <span className="sr-only">, {words.state[state]}</span> : null}
          {beside && elapsed ? (
            <span className="ml-auto flex h-5 shrink-0 items-center pl-1.5 text-meta text-[color:var(--text-muted)]">
              {elapsed}
            </span>
          ) : null}
        </span>
        {says ? (
          <span
            className={`flex min-w-0 items-center gap-x-1.5 gap-y-1 whitespace-nowrap text-meta text-[color:var(--text-muted)] ${
              // The counts take a line of their own before they cut the words off.
              changed ? 'flex-wrap' : ''
            }`}
          >
            {(mark && !header) || state === 'failed' || description ? (
              <span className="flex min-w-0 max-w-full items-center gap-1.5">
                {header ? null : mark}
                {state === 'failed' ? (
                  <span className="shrink-0 text-[color:var(--tone-error)]">{words.state.failed}</span>
                ) : null}
                {description ? <span className="min-w-0 truncate">{description}</span> : null}
              </span>
            ) : null}
            {changed || (elapsed && !beside) ? (
              <span className="flex shrink-0 grow items-center gap-1.5">
                <DiffStatPill
                  added={added}
                  removed={removed}
                  ariaLabel={[
                    ...(added > 0 ? [words.linesAdded(added)] : []),
                    ...(removed > 0 ? [words.linesRemoved(removed)] : []),
                  ].join(', ')}
                />
                {beside ? null : elapsed}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </div>
  )
}
