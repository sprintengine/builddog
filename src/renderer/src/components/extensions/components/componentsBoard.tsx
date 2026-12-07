// A components panel's board: a Board of Lanes of BoardCards, drawn with the
// app's own lane (ui/BoardLane) and card (ui/TaskCard), the same two the
// workflow board draws with, and the marks a card carries (Icon, AgentIcon)
// and the StackedProgress bar a board's header shows.
//
// A drag is the window's until it is dropped: the board draws the card in
// flight and the drop line here, and sends one `onMove` on the drop. A
// keyboard move (Alt and an arrow key) sends one `onMove` for each press,
// worked out against the lanes as drawn then; a key that auto-repeats sends
// nothing. So a move never floods the frame's message budget, and nothing is
// left unsent to lose. Once sent, the board keeps drawing the card where it was
// put until the panel's tree shows it there, or a moment passes and the
// panel's word stands; then, if the card is somewhere else, it says where.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import { copy } from '../../../../../shared/copy'
import type { AgentCli } from '../../../../../shared/workspace'
import type { ComponentChild, ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import CliIcon from '../../CliIcon'
import { harnessName } from '../../panels/agentChat/subagentIcon'
import { BoardLane, BoardLaneDropIndicator } from '../../ui/BoardLane'
import { StackedProgress } from '../../ui/StackedProgress'
import { TaskCard, TaskCardFooterText } from '../../ui/TaskCard'
import { Tooltip } from '../../ui/Tooltip'
import { ComponentIcon } from './componentIcons'
import { callbackOf, ColumnContext, isMac, QuietTextContext, toneInk, useComponents } from './componentsContext'

type Props = { node: ComponentNode; path: string }

const t = copy.extensions.components.componentsBoard

/** How long a sent move is drawn while the panel's tree has not caught up with it. */
export const BOARD_MOVE_HOLD_MS = 1500

/** A move as `onMove` hears it: `index` is the card's place in its new lane, the card left out. */
export type BoardMoveArgs = { cardId: string; fromLaneId: string; toLaneId: string; index: number }

type Drag = { cardId: string; fromLaneId: string; overLaneId: string | null; rawIndex: number }
/**
 * A move sent and still drawn ahead of the panel: `tree` is the panel's lanes
 * when it was sent, so the move is let go only once a newer tree shows it.
 */
type Held = BoardMoveArgs & { seq: number; tree: ComponentNode[] }

const isNode = (child: ComponentChild, type: string): child is ComponentNode =>
  typeof child === 'object' && child.type === type

const lanesOf = (board: ComponentNode): ComponentNode[] =>
  board.children.filter((child): child is ComponentNode => isNode(child, 'Lane'))

const cardsOf = (lane: ComponentNode): ComponentNode[] =>
  lane.children.filter((child): child is ComponentNode => isNode(child, 'BoardCard'))

const laneId = (lane: ComponentNode): string => String(lane.props.id)
const cardId = (card: ComponentNode): string => String(card.props.id)
const accepts = (lane: ComponentNode): boolean => lane.props.acceptsDrop !== false

/** Where a card is drawn: its lane and its place there. */
function locate(lanes: ComponentNode[], id: string): { lane: ComponentNode; index: number } | null {
  for (const lane of lanes) {
    const index = cardsOf(lane).findIndex((card) => cardId(card) === id)
    if (index >= 0) return { lane, index }
  }
  return null
}

/** The lanes with a move applied, as the window draws them before the panel has. */
export function applyBoardMove(lanes: ComponentNode[], move: BoardMoveArgs): ComponentNode[] {
  const from = locate(lanes, move.cardId)
  if (!from || !lanes.some((lane) => laneId(lane) === move.toLaneId)) return lanes
  const card = cardsOf(from.lane)[from.index]!
  return lanes.map((lane) => {
    const own = laneId(lane)
    if (own !== laneId(from.lane) && own !== move.toLaneId) return lane
    const cards = cardsOf(lane).filter((each) => cardId(each) !== move.cardId)
    if (own === move.toLaneId) cards.splice(Math.max(0, Math.min(move.index, cards.length)), 0, card)
    const rest = lane.children.filter((child) => !isNode(child, 'BoardCard'))
    return { ...lane, children: [...cards, ...rest] }
  })
}

type BoardContextValue = {
  drag: Drag | null
  hintId: string
  /** The board has an `onMove`: without one, its cards stay where the panel puts them. */
  movable: boolean
  startDrag(card: string, lane: string): void
  over(lane: string, rawIndex: number): void
  leave(lane: string): void
  drop(lane: string): void
  endDrag(): void
  keyMove(card: string, event: KeyboardEvent<HTMLLIElement>): void
}

const BoardContext = createContext<BoardContextValue | null>(null)

function useBoard(): BoardContextValue {
  const value = useContext(BoardContext)
  if (!value) throw new Error(t.outsideBoard)
  return value
}

/** A Board: its lanes side by side, the board's row scrolling past their floor. */
export function BoardView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const hintId = useId()
  const container = useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  // The moves sent and not yet shown by the panel, oldest first, one per card.
  const [held, setHeld] = useState<Held[]>([])
  const [said, setSaid] = useState('')
  // The card that a keyboard move just moved, focused again once, on the render that moves it.
  const focusCard = useRef<string | null>(null)
  const seq = useRef(0)
  const holdTimers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const onMove = callbackOf(node.props.onMove)

  const treeLanes = useMemo(() => lanesOf(node), [node])
  const lanes = useMemo(() => held.reduce(applyBoardMove, treeLanes), [treeLanes, held])
  // The newest tree and holds, for a hold that runs out after a later render.
  const latest = useRef({ treeLanes, held })
  latest.current = { treeLanes, held }

  // A held move is let go once a newer tree from the panel shows the card where it was put.
  useEffect(() => {
    setHeld((now) => {
      const kept = now.filter((move) => {
        if (move.tree === treeLanes) return true
        const at = locate(treeLanes, move.cardId)
        return !(at && laneId(at.lane) === move.toLaneId && at.index === move.index)
      })
      return kept.length === now.length ? now : kept
    })
  }, [treeLanes])
  useEffect(() => {
    const timers = holdTimers.current
    return () => {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  // Focus follows a card that the keyboard moved. Moving its element in the
  // lane, or drawing it afresh in another lane, drops its focus, so the render
  // that moves it gives the focus back. Only that render: focus that the person
  // then moves on (to the lane's foot, to another card) stays where they put it.
  useLayoutEffect(() => {
    const id = focusCard.current
    if (id === null) return
    focusCard.current = null
    const card = Array.from(container.current?.querySelectorAll<HTMLElement>('[data-board-card]') ?? []).find(
      (element) => element.dataset.boardCard === id,
    )
    if (card && document.activeElement !== card) card.focus()
  })

  const say = useCallback((lanesNow: ComponentNode[], id: string, words: typeof t.moved) => {
    const card = locate(lanesNow, id)
    if (!card) return
    const title = String(cardsOf(card.lane)[card.index]?.props.title ?? '')
    setSaid(words(title, String(card.lane.props.title ?? ''), card.index + 1, cardsOf(card.lane).length))
  }, [])

  /**
   * Send a move that the person made against the lanes as drawn. A move to
   * where the card is drawn is no move. Otherwise it is sent, even when it
   * takes the card back to where the panel's tree still has it: the panel
   * applies moves in order, and has yet to apply the one that this undoes.
   */
  const send = useCallback(
    (move: BoardMoveArgs) => {
      const from = locate(lanes, move.cardId)
      if (!from || !onMove) return false
      if (laneId(from.lane) === move.toLaneId && from.index === move.index) return false
      const args: BoardMoveArgs = {
        cardId: move.cardId,
        fromLaneId: laneId(from.lane),
        toLaneId: move.toLaneId,
        index: move.index,
      }
      const hold: Held = { ...args, seq: ++seq.current, tree: treeLanes }
      setHeld((now) => [...now.filter((each) => each.cardId !== args.cardId), hold])
      view.send(onMove, [args])
      const timer = setTimeout(() => {
        holdTimers.current.delete(timer)
        const { held: still, treeLanes: tree } = latest.current
        if (!still.some((each) => each.seq === hold.seq)) return
        const rest = still.filter((each) => each.seq !== hold.seq)
        setHeld(rest)
        // The panel did not put the card there: say where it is.
        const drawn = rest.reduce(applyBoardMove, tree)
        const at = locate(drawn, args.cardId)
        if (at && (laneId(at.lane) !== args.toLaneId || at.index !== args.index)) say(drawn, args.cardId, t.isAt)
      }, BOARD_MOVE_HOLD_MS)
      holdTimers.current.add(timer)
      return true
    },
    [lanes, treeLanes, onMove, view, say],
  )

  const value = useMemo<BoardContextValue>(
    () => ({
      drag,
      hintId,
      movable: onMove !== undefined,
      startDrag: (card, lane) => {
        if (view.inert) return
        setDrag({ cardId: card, fromLaneId: lane, overLaneId: null, rawIndex: 0 })
      },
      over: (lane, rawIndex) =>
        setDrag((now) =>
          now && (now.overLaneId !== lane || now.rawIndex !== rawIndex) ? { ...now, overLaneId: lane, rawIndex } : now,
        ),
      leave: (lane) => setDrag((now) => (now && now.overLaneId === lane ? { ...now, overLaneId: null } : now)),
      drop: (lane) => {
        if (!drag || view.inert) return
        const target = lanes.find((each) => laneId(each) === lane)
        const from = locate(lanes, drag.cardId)
        setDrag(null)
        if (!target || !from || !accepts(target)) return
        // The indicator's place counts the card itself while it is in its own lane.
        const index = laneId(from.lane) === lane && drag.rawIndex > from.index ? drag.rawIndex - 1 : drag.rawIndex
        send({ cardId: drag.cardId, fromLaneId: laneId(from.lane), toLaneId: lane, index })
      },
      endDrag: () => setDrag(null),
      keyMove: (card, event) => {
        if (view.inert || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
        const direction = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }[event.key]
        if (direction === undefined) return
        event.preventDefault()
        // One move for each press: a held key's repeats move nothing.
        if (event.repeat) return
        const at = locate(lanes, card)
        if (!at) return
        let move: BoardMoveArgs | null = null
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          const index = at.index + direction
          if (accepts(at.lane) && index >= 0 && index < cardsOf(at.lane).length)
            move = { cardId: card, fromLaneId: laneId(at.lane), toLaneId: laneId(at.lane), index }
        } else {
          const start = lanes.indexOf(at.lane)
          for (let next = start + direction; next >= 0 && next < lanes.length; next += direction) {
            const lane = lanes[next]!
            if (!accepts(lane)) continue
            move = {
              cardId: card,
              fromLaneId: laneId(at.lane),
              toLaneId: laneId(lane),
              index: Math.min(at.index, cardsOf(lane).length),
            }
            break
          }
        }
        if (!move || !send(move)) return
        // The moved card's element is moved or drawn afresh, which drops its focus: give it back once.
        focusCard.current = card
        say(applyBoardMove(lanes, move), card, t.moved)
      },
    }),
    [drag, hintId, onMove, lanes, view, send, say],
  )

  return (
    <BoardContext.Provider value={value}>
      <div
        ref={container}
        role="group"
        aria-label={String(node.props.label ?? '')}
        data-component-board=""
        className="flex min-h-0 min-w-0 gap-3 overflow-x-auto"
      >
        <ColumnContext.Provider value={true}>
          {lanes.map((lane) => (
            <LaneView key={`lane:${laneId(lane)}`} node={lane} path={`${path}/lane:${laneId(lane)}`} />
          ))}
        </ColumnContext.Provider>
        <span id={hintId} hidden>
          {t.moveHint(isMac())}
        </span>
        <span role="status" aria-live="polite" className="sr-only">
          {said}
        </span>
      </div>
    </BoardContext.Provider>
  )
}

function LaneView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const board = useBoard()
  const id = laneId(node)
  const cards = cardsOf(node)
  const foot = node.children.filter((child): child is ComponentNode => isNode(child, 'LaneFoot'))
  const open = accepts(node)
  const drag = board.drag
  const state = !drag
    ? 'default'
    : !open
      ? 'dimmed'
      : drag.overLaneId === id
        ? 'legal-drop-target'
        : drag.fromLaneId === id
          ? 'source'
          : 'default'
  const items: ReactNode[] = cards.map((card) => (
    <BoardCardView key={`card:${cardId(card)}`} node={card} path={`${path}/card:${cardId(card)}`} laneId={id} />
  ))
  if (drag && open && drag.overLaneId === id)
    items.splice(Math.min(drag.rawIndex, items.length), 0, <BoardLaneDropIndicator key="drop" />)
  return (
    <BoardLane
      label={String(node.props.title ?? '')}
      count={typeof node.props.count === 'number' ? node.props.count : cards.length}
      {...(typeof node.props.icon === 'string'
        ? {
            glyph: (
              <span className="flex text-[color:var(--text-subtle)]">
                <ComponentIcon name={node.props.icon} className="icon-xs" ink="inherit" />
              </span>
            ),
          }
        : {})}
      flipKey={cards.map(cardId).join(',')}
      state={state}
      minWidth={200}
      {...(typeof node.props.emptyText === 'string' ? { emptyText: node.props.emptyText } : {})}
      {...(foot.length
        ? {
            foot: foot.map((each, index) => (
              <div key={each.key ?? `#${index}`} className="flex min-w-0 flex-col gap-1.5">
                {view.renderChildren(each.children, `${path}/foot:${each.key ?? index}`)}
              </div>
            )),
          }
        : {})}
      {...(drag && open
        ? {
            dnd: {
              onDragOver: (rawIndex: number) => board.over(id, rawIndex),
              onDragLeave: () => board.leave(id),
              onDrop: () => board.drop(id),
            },
          }
        : {})}
      data={{ 'data-component-lane': id }}
    >
      {items}
    </BoardLane>
  )
}

/** The footer's children with the first text run taking the room that is left. */
function footerOf(node: ComponentNode, path: string, render: (children: ComponentChild[], path: string) => ReactNode) {
  const children = node.children
  const first = children.findIndex((child) => typeof child === 'string' || isNode(child, 'Text'))
  if (first < 0) return render(children, path)
  let end = first + 1
  if (typeof children[first] === 'string') while (end < children.length && typeof children[end] === 'string') end++
  return (
    <>
      {first > 0 ? render(children.slice(0, first), `${path}/lead`) : null}
      <TaskCardFooterText>{render(children.slice(first, end), `${path}/text`)}</TaskCardFooterText>
      {end < children.length ? render(children.slice(end), `${path}/end`) : null}
    </>
  )
}

function BoardCardView({ node, path, laneId: lane }: Props & { laneId: string }): JSX.Element {
  const view = useComponents()
  const board = useBoard()
  const id = cardId(node)
  const callback = callbackOf(node.props.onPress)
  const draggable = node.props.draggable === true && board.movable && !view.inert
  const footer = node.children.length ? (
    <QuietTextContext.Provider value={true}>
      <FootContext.Provider value={true}>{footerOf(node, path, view.renderChildren)}</FootContext.Provider>
    </QuietTextContext.Provider>
  ) : undefined
  return (
    <TaskCard
      variant="card"
      leading={null}
      title={String(node.props.title ?? '')}
      ariaLabel={String(node.props.title ?? '')}
      {...(typeof node.props.description === 'string' && node.props.description
        ? { supporting: node.props.description }
        : {})}
      {...(footer ? { footer } : {})}
      selected={node.props.selected === true}
      {...(callback
        ? {
            onSelect: () => {
              if (view.inert) return
              // A card moves, so its press grants no gesture, and takes back one still open.
              view.grantGesture(false)
              view.send(callback, [])
            },
          }
        : {})}
      focusable={draggable}
      {...(draggable
        ? {
            draggable: true,
            describedBy: board.hintId,
            onKeyDown: (event: KeyboardEvent<HTMLLIElement>) => board.keyMove(id, event),
            onDragStart: (event) => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('application/x-builddog-board-card', id)
              board.startDrag(id, lane)
            },
            onDragEnd: () => board.endDrag(),
          }
        : {})}
      flipKey={id}
      data={{ 'data-board-card': id }}
    />
  )
}

/** Inside a card's footer: marks draw at the inline size. */
const FootContext = createContext(false)

/** A runtime's mark; the model it drives is its tooltip and part of its name. */
export function AgentIconView({ node }: Props): JSX.Element {
  const foot = useContext(FootContext)
  const cli = String(node.props.cli ?? '')
  const harness = harnessName(cli)
  const words = typeof node.props.model === 'string' ? t.agent(harness, node.props.model) : harness
  // Not a control: the tooltip is the pointer's, and the words are the mark's
  // own name (design-system/components/tooltip, the one pointer-only trigger).
  return (
    <Tooltip content={words}>
      <span role="img" aria-label={words} data-agent-icon={cli} className="inline-flex shrink-0 items-center">
        <CliIcon cli={cli as AgentCli} className={foot ? 'icon-xs' : 'icon-sm'} />
      </span>
    </Tooltip>
  )
}

/** A glyph on its own: with a label, an image with that name and tooltip; without, decoration. */
export function IconView({ node }: Props): JSX.Element {
  const foot = useContext(FootContext)
  const name = String(node.props.name ?? '')
  const ink = toneInk(node.props.tone)
  const label = typeof node.props.label === 'string' && node.props.label ? node.props.label : undefined
  const glyph = (
    <ComponentIcon name={name} className={foot ? 'icon-xs' : 'icon-sm'} {...(ink ? { ink: 'inherit' as const } : {})} />
  )
  const mark = (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      data-component-mark={name}
      className="inline-flex shrink-0 items-center"
      style={ink ? { color: ink } : undefined}
    >
      {glyph}
    </span>
  )
  return label ? <Tooltip content={label}>{mark}</Tooltip> : mark
}

const amount = (value: unknown): number => (typeof value === 'number' ? value : 0)

export function StackedProgressView({ node }: Props): JSX.Element {
  const label = String(node.props.label ?? '')
  const counts = {
    done: amount(node.props.done),
    review: amount(node.props.inReview),
    progress: amount(node.props.inProgress),
    remaining: amount(node.props.remaining),
  }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {node.props.labelHidden ? null : (
        <span aria-hidden="true" className="text-meta text-[color:var(--text-muted)]">
          {label}
        </span>
      )}
      <StackedProgress counts={counts} label={label} />
    </div>
  )
}
