// A components panel's board: a Board of Lanes of BoardCards, drawn with the
// app's own lane (ui/BoardLane) and card (ui/TaskCard), the same two the
// workflow board draws with, and the marks a card carries (Icon, AgentIcon)
// and the StackedProgress bar a board's header shows.
//
// A move is the window's until it lands. While a card is dragged, or moved
// with Alt and an arrow key, the board draws the move here and sends nothing:
// a drag sends one `onMove` when it is dropped, and a burst of key presses
// sends one when the keys have rested. So a move never floods the frame's
// message budget, however long the drag or however fast the keys repeat. Once
// sent, the board keeps drawing the card where it was put until the panel's
// tree shows it there, or a moment passes and the panel's word stands.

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

/** How long a burst of keyboard moves rests before it is sent as one move. */
export const BOARD_KEY_MOVE_SETTLE_MS = 400
/** How long a sent move is drawn while the panel's tree has not caught up with it. */
export const BOARD_MOVE_HOLD_MS = 1500

/** A move as `onMove` hears it: `index` is the card's place in its new lane, the card left out. */
export type BoardMoveArgs = { cardId: string; fromLaneId: string; toLaneId: string; index: number }

type Drag = { cardId: string; fromLaneId: string; overLaneId: string | null; rawIndex: number }
/** A move drawn ahead of the panel: `sent` once `onMove` has it. */
type Pending = BoardMoveArgs & { sent: boolean }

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
  const [pending, setPending] = useState<Pending | null>(null)
  const [said, setSaid] = useState('')
  const focusCard = useRef<string | null>(null)
  const keyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onMove = callbackOf(node.props.onMove)

  const treeLanes = useMemo(() => lanesOf(node), [node])
  const lanes = useMemo(() => (pending ? applyBoardMove(treeLanes, pending) : treeLanes), [treeLanes, pending])

  // A sent move stops being drawn once the panel's tree shows it, or after the hold.
  useEffect(() => {
    if (!pending?.sent) return
    const at = locate(treeLanes, pending.cardId)
    if (at && laneId(at.lane) === pending.toLaneId && at.index === pending.index) setPending(null)
  }, [treeLanes, pending])
  useEffect(
    () => () => {
      if (keyTimer.current) clearTimeout(keyTimer.current)
      if (holdTimer.current) clearTimeout(holdTimer.current)
    },
    [],
  )

  // Focus follows a card the keyboard moved: it is drawn afresh in its new lane.
  useLayoutEffect(() => {
    const id = focusCard.current
    if (id === null || !container.current) return
    const card = Array.from(container.current.querySelectorAll<HTMLElement>('[data-board-card]')).find(
      (element) => element.dataset.boardCard === id,
    )
    if (card && document.activeElement !== card) card.focus()
  })

  const send = useCallback(
    (move: Pending) => {
      const from = locate(treeLanes, move.cardId)
      // A move back to where the panel has the card is no move.
      if (!from || (laneId(from.lane) === move.toLaneId && from.index === move.index) || !onMove) {
        setPending(null)
        return
      }
      const args: BoardMoveArgs = {
        cardId: move.cardId,
        fromLaneId: laneId(from.lane),
        toLaneId: move.toLaneId,
        index: move.index,
      }
      setPending({ ...args, sent: true })
      view.send(onMove, [args])
      if (holdTimer.current) clearTimeout(holdTimer.current)
      holdTimer.current = setTimeout(() => setPending((now) => (now?.sent ? null : now)), BOARD_MOVE_HOLD_MS)
    },
    [treeLanes, onMove, view],
  )

  const announce = useCallback((lanesNow: ComponentNode[], move: BoardMoveArgs) => {
    const lane = lanesNow.find((each) => laneId(each) === move.toLaneId)
    const card = locate(lanesNow, move.cardId)
    if (!lane || !card) return
    const title = String(cardsOf(card.lane)[card.index]?.props.title ?? '')
    setSaid(t.moved(title, String(lane.props.title ?? ''), card.index + 1, cardsOf(lane).length))
  }, [])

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
        send({ cardId: drag.cardId, fromLaneId: laneId(from.lane), toLaneId: lane, index, sent: false })
      },
      endDrag: () => setDrag(null),
      keyMove: (card, event) => {
        if (view.inert || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
        const direction = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }[event.key]
        if (direction === undefined) return
        event.preventDefault()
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
        if (!move) return
        focusCard.current = card
        const drawn = { ...move, sent: false }
        setPending(drawn)
        announce(applyBoardMove(lanes, move), move)
        if (keyTimer.current) clearTimeout(keyTimer.current)
        keyTimer.current = setTimeout(() => send(drawn), BOARD_KEY_MOVE_SETTLE_MS)
      },
    }),
    [drag, hintId, onMove, lanes, view, send, announce],
  )

  return (
    <BoardContext.Provider value={value}>
      <div
        ref={container}
        role="group"
        aria-label={String(node.props.label ?? '')}
        data-component-board=""
        className="flex min-h-0 min-w-0 gap-3 overflow-x-auto"
        onBlur={(event) => {
          // A burst of moves still resting is sent when focus leaves the board.
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
          focusCard.current = null
          if (keyTimer.current && pending && !pending.sent) {
            clearTimeout(keyTimer.current)
            keyTimer.current = null
            send(pending)
          }
        }}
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
