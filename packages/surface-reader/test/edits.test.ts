// Numbered edits: a board's move is drawn at once as a pending edit, sent once
// with its number, and replayed over every update from the worker until the
// worker answers it. A late update cannot undo it, a refusal takes it back,
// and an update that removes what it moves drops it without an error.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ComponentNode } from '../../extension-sdk/src/components/tree.js'
import { createSurfaceReader, type SurfaceActionMessage, type SurfaceReader } from '../src/index.js'
import type { SurfaceUp } from '../../extension-sdk/src/surfaces/envelope.js'
import { createFakeWorker, type FakeModel } from './fakeWorker.js'

/** The props that name a lane and a card in the surface form. */
const LANE_NAME = 'laneId'
const CARD_NAME = 'cardId'

const BOARD = [
  {
    id: 'root',
    component: 'Board',
    label: 'Sprint',
    onMove: { event: { name: 'card.move' } },
    children: { componentId: 'lane', path: '/lanes', key: 'id' },
  },
  {
    id: 'lane',
    component: 'Lane',
    [LANE_NAME]: { '@path': 'id' },
    title: { '@path': 'title' },
    count: { '@path': 'total' },
    children: { componentId: 'card', path: 'cards', key: 'id' },
  },
  {
    id: 'card',
    component: 'BoardCard',
    [CARD_NAME]: { '@path': 'id' },
    title: { '@path': 'title' },
    draggable: true,
  },
]

const lanes = () => [
  {
    id: 'todo',
    title: 'To do',
    total: 12,
    cards: [
      { id: 'a', title: 'Alpha' },
      { id: 'b', title: 'Beta' },
    ],
  },
  { id: 'doing', title: 'Doing', total: 1, cards: [{ id: 'c', title: 'Gamma' }] },
]

/** The worker's move: the card out of the lane it left and into the lane it entered, and the counts. */
function applyMove(action: SurfaceActionMessage['action'], model: FakeModel): string | void {
  const move = action.context.$event as { cardId: string; fromLaneId: string; toLaneId: string; index: number }
  if (move.toLaneId === 'done') return 'Only a merged pull request moves a card to Done.'
  const all = model.read('/lanes') as ReturnType<typeof lanes>
  const from = all.findIndex((lane) => lane.id === move.fromLaneId)
  const to = all.findIndex((lane) => lane.id === move.toLaneId)
  const card = all[from]!.cards.find((each) => each.id === move.cardId)
  if (!card) return 'That card is gone.'
  all[from]!.cards = all[from]!.cards.filter((each) => each.id !== move.cardId)
  all[to]!.cards.splice(move.index, 0, card)
  if (from !== to) {
    all[from]!.total -= 1
    all[to]!.total += 1
  }
  model.write('/lanes', all)
}

function board(reader: SurfaceReader): ComponentNode {
  const view = reader.view()
  assert.ok(view.ok, view.ok ? '' : view.error)
  assert.deepEqual(view.warnings, [])
  return view.tree as ComponentNode
}

/** Each lane's id, count and cards, as drawn. */
function drawn(reader: SurfaceReader): Record<string, { count: unknown; cards: string[] }> {
  return Object.fromEntries(
    board(reader).children.map((child) => {
      const lane = child as ComponentNode
      return [
        String(lane.props.id),
        {
          count: lane.props.count,
          cards: lane.children.map((card) => String((card as ComponentNode).props.id)),
        },
      ]
    }),
  )
}

function move(reader: SurfaceReader, cardId: string, toLaneId: string, index: number): void {
  const onMove = (board(reader).props.onMove as { $callback: string }).$callback
  const at = Object.entries(drawn(reader)).find(([, lane]) => lane.cards.includes(cardId))!
  reader.dispatch(onMove, [{ cardId, fromLaneId: at[0], toLaneId, index }])
}

const setup = () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: BOARD,
    data: { lanes: lanes() },
    onAction: applyMove,
  })
  return { worker, viewer: worker.connect() }
}

test('a move is drawn at once, counts and all, and one action goes with its number and the revision', () => {
  const { viewer } = setup()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  assert.deepEqual(drawn(reader), {
    todo: { count: 11, cards: ['b'] },
    doing: { count: 2, cards: ['a', 'c'] },
  })
  assert.equal(viewer.up.length, 1)
  const up = viewer.up[0]!
  assert.equal(up.edit, 1)
  assert.equal(up.revision, 1)
  assert.deepEqual((up.message as SurfaceActionMessage).action.context, {
    $event: { cardId: 'a', fromLaneId: 'todo', toLaneId: 'doing', index: 0, beforeCardId: 'c' },
  })
  assert.deepEqual(reader.pendingEdits, [1])
  viewer.settle()
  assert.deepEqual(reader.pendingEdits, [])
  assert.deepEqual(drawn(reader), {
    todo: { count: 11, cards: ['b'] },
    doing: { count: 2, cards: ['a', 'c'] },
  })
})

test('an update that the worker sent before it saw the move does not undo it', () => {
  const { worker, viewer } = setup()
  const { reader } = viewer
  // The worker renames a card; the update is on its way when the person moves another card.
  worker.update('/lanes/0/cards/1/title', 'Beta, renamed')
  move(reader, 'a', 'doing', 1)
  viewer.deliverDown()
  assert.deepEqual(drawn(reader).doing!.cards, ['c', 'a'], 'the late update did not undo the move')
  assert.equal(
    (board(reader).children[0] as ComponentNode).children.map((card) => (card as ComponentNode).props.title)[0],
    'Beta, renamed',
    'and its own change is drawn',
  )
  assert.deepEqual(reader.pendingEdits, [1])
  viewer.settle()
  assert.deepEqual(reader.pendingEdits, [])
  assert.deepEqual(drawn(reader).doing!.cards, ['c', 'a'])
  assert.deepEqual(worker.read('/lanes/1/cards'), [
    { id: 'c', title: 'Gamma' },
    { id: 'a', title: 'Alpha' },
  ])
})

test('a refused move goes back, and the reader gives the sentence to show', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: BOARD,
    data: { lanes: [...lanes(), { id: 'done', title: 'Done', total: 0, cards: [] }] },
    onAction: applyMove,
  })
  const viewer = worker.connect()
  move(viewer.reader, 'a', 'done', 0)
  assert.deepEqual(drawn(viewer.reader).done!.cards, ['a'])
  viewer.settle()
  assert.deepEqual(viewer.refusals, ['Only a merged pull request moves a card to Done.'])
  assert.deepEqual(drawn(viewer.reader).done!.cards, [])
  assert.deepEqual(drawn(viewer.reader).todo, { count: 12, cards: ['a', 'b'] })
})

test('two moves in flight: the first is refused, and the second stays drawn until it is applied', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: BOARD,
    data: { lanes: [...lanes(), { id: 'done', title: 'Done', total: 0, cards: [] }] },
    onAction: applyMove,
  })
  const viewer = worker.connect()
  const { reader } = viewer
  move(reader, 'a', 'done', 0)
  move(reader, 'b', 'doing', 0)
  assert.deepEqual(
    viewer.up.map((up) => up.edit),
    [1, 2],
  )
  assert.deepEqual(drawn(reader), {
    todo: { count: 10, cards: [] },
    doing: { count: 2, cards: ['b', 'c'] },
    done: { count: 1, cards: ['a'] },
  })
  viewer.deliverUp(1)
  viewer.deliverDown()
  assert.deepEqual(viewer.refusals, ['Only a merged pull request moves a card to Done.'])
  assert.deepEqual(reader.pendingEdits, [2])
  assert.deepEqual(drawn(reader), {
    todo: { count: 11, cards: ['a'] },
    doing: { count: 2, cards: ['b', 'c'] },
    done: { count: 0, cards: [] },
  })
  viewer.settle()
  assert.deepEqual(reader.pendingEdits, [])
  assert.deepEqual(drawn(reader), {
    todo: { count: 11, cards: ['a'] },
    doing: { count: 2, cards: ['b', 'c'] },
    done: { count: 0, cards: [] },
  })
})

test('an update that removes the card that a pending move moves drops the move without an error', () => {
  const { worker, viewer } = setup()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  // Someone else deleted the card before the worker saw this viewer's move.
  worker.update('/lanes/0/cards', [{ id: 'b', title: 'Beta' }])
  viewer.deliverDown()
  assert.ok(viewer.received.every((result) => result.ok))
  assert.deepEqual(reader.pendingEdits, [])
  assert.deepEqual(drawn(reader).doing!.cards, ['c'])
  assert.deepEqual(drawn(reader).todo!.cards, ['b'])
  viewer.settle()
  assert.deepEqual(viewer.refusals, ['That card is gone.'])
  assert.deepEqual(drawn(reader).doing!.cards, ['c'])
})

test('a reconnect starts from a fresh snapshot: the moves on their way are dropped and the numbers start again', () => {
  const { worker, viewer } = setup()
  const { reader } = viewer
  reader.dispatch((board(reader).props.onMove as { $callback: string }).$callback, [
    { cardId: 'a', fromLaneId: 'todo', toLaneId: 'doing', index: 0 },
  ])
  // The connection drops with the move unsent; another viewer moves a card meanwhile.
  worker.update('/lanes/0/cards', [{ id: 'a', title: 'Alpha' }])
  worker.update('/lanes/1/cards', [
    { id: 'c', title: 'Gamma' },
    { id: 'b', title: 'Beta' },
  ])
  viewer.reconnect()
  assert.deepEqual(reader.pendingEdits, [])
  assert.deepEqual(drawn(reader).todo!.cards, ['a'])
  assert.deepEqual(drawn(reader).doing!.cards, ['c', 'b'])
  move(reader, 'a', 'doing', 2)
  assert.equal(viewer.up.at(-1)!.edit, 1)
  assert.equal(viewer.up.at(-1)!.revision, worker.revision)
})

test('a message older than the surface’s revision is refused, and the surface stays as it was', () => {
  const { worker, viewer } = setup()
  worker.update('/lanes/0/title', 'Backlog')
  worker.update('/lanes/0/title', 'Inbox')
  viewer.deliverDownAt(1)
  viewer.deliverDown()
  assert.equal(viewer.received.at(-1)!.ok, false)
  assert.equal((board(viewer.reader).children[0] as ComponentNode).props.title, 'Inbox')
})

test('a move that the reader cannot draw ahead (a static card) is numbered like any action, and nothing waits', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: [
      {
        id: 'root',
        component: 'Board',
        label: 'Sprint',
        onMove: { event: { name: 'card.move' } },
        children: ['todo', 'doing'],
      },
      { id: 'todo', component: 'Lane', [LANE_NAME]: 'todo', title: 'To do', children: ['only'] },
      { id: 'doing', component: 'Lane', [LANE_NAME]: 'doing', title: 'Doing', children: [] },
      { id: 'only', component: 'BoardCard', [CARD_NAME]: 'only', title: 'Only', draggable: true },
    ],
    data: {},
  })
  const viewer = worker.connect()
  move(viewer.reader, 'only', 'doing', 0)
  assert.equal(viewer.up.length, 1)
  assert.equal(viewer.up[0]!.edit, 1)
  assert.deepEqual(viewer.reader.pendingEdits, [])
  assert.deepEqual(drawn(viewer.reader).todo!.cards, ['only'])
})

test('a move past the cap of waiting changes is drawn where the data says, and still numbered', () => {
  const { viewer } = setup()
  const { reader } = viewer
  // 64 moves wait for the worker: the card goes back and forth between the two lanes.
  for (let each = 0; each < 64; each++) move(reader, 'a', each % 2 === 0 ? 'doing' : 'todo', 0)
  assert.equal(reader.pendingEdits.length, 64)
  const before = drawn(reader)
  move(reader, 'b', 'doing', 0)
  assert.equal(viewer.up.at(-1)!.edit, 65)
  assert.equal(reader.pendingEdits.length, 64)
  assert.deepEqual(drawn(reader), before, 'the 65th move is not drawn ahead')
})

test('every action is numbered, and a refused one that changed nothing here gives its sentence too', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: [
      { id: 'root', component: 'Stack', children: ['archive', 'broken'] },
      { id: 'archive', component: 'Button', text: 'Archive', onPress: { event: { name: 'sprint.archive' } } },
      { id: 'broken', component: 'Button', text: 'Broken', onPress: { event: { name: 'sprint.broken' } } },
    ],
    data: {},
    onAction: (action) => {
      if (action.name === 'sprint.archive') return 'This device may only look at the sprint.'
      throw new Error('the handler fell over')
    },
  })
  const viewer = worker.connect()
  const press = (key: string) => {
    const view = viewer.reader.view()
    assert.ok(view.ok)
    const button = (view.tree as ComponentNode).children.find(
      (child) => (child as ComponentNode).key === key,
    ) as ComponentNode
    viewer.reader.dispatch((button.props.onPress as { $callback: string }).$callback, [], { gesture: true })
  }
  press('archive')
  press('broken')
  assert.deepEqual(
    viewer.up.map((up) => up.edit),
    [1, 2],
  )
  assert.deepEqual(viewer.reader.pendingEdits, [])
  viewer.settle()
  assert.deepEqual(viewer.refusals, [
    'This device may only look at the sprint.',
    'The panel could not do that: the handler fell over',
  ])
})

const update = (path: string, value?: unknown) => ({
  version: '1.0',
  updateDataModel: { surfaceId: 'sprint', path, ...(value === undefined ? {} : { value }) },
})

test('a move that the worker applies reaches another viewer as one envelope, so the card neither vanishes nor doubles', () => {
  const { worker, viewer } = setup()
  const other = worker.connect()
  move(viewer.reader, 'a', 'doing', 0)
  viewer.deliverUp()
  assert.equal(other.down.length, 1, 'both lanes change in one envelope')
  other.deliverDown(1)
  assert.deepEqual(drawn(other.reader), {
    todo: { count: 11, cards: ['b'] },
    doing: { count: 2, cards: ['a', 'c'] },
  })
})

test('an envelope is one transaction: when one of its messages is refused, none of them is applied', () => {
  const { viewer } = setup()
  const { reader } = viewer
  const result = reader.receive({
    surface: 'sprint',
    revision: 2,
    appliedEdit: 0,
    messages: [update('/lanes/0/title', 'Backlog'), update('/lanes/1/title', 'Now'), { version: '0.9' }],
  })
  assert.equal(result.ok, false)
  assert.deepEqual(
    board(reader).children.map((lane) => (lane as ComponentNode).props.title),
    ['To do', 'Doing'],
  )
  assert.equal(reader.revision, 1)
  const many = reader.receive({
    surface: 'sprint',
    revision: 2,
    appliedEdit: 0,
    messages: Array.from({ length: 257 }, () => update('/lanes/0/title', 'Backlog')),
  })
  assert.deepEqual(many, { ok: false, error: 'An envelope carries its messages in a list of at most 256.' })
})

test('an update that replaces the whole model with something that is not an object is refused, and nothing changes', () => {
  const { viewer } = setup()
  const { reader } = viewer
  const result = reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 0, messages: [update('/', 5)] })
  assert.deepEqual(result, {
    ok: false,
    error: 'An updateDataModel that replaces the whole model gives it as an object.',
  })
  assert.deepEqual(drawn(reader).todo!.cards, ['a', 'b'])
})

test('an envelope carries one components message at most, a createSurface first and a deleteSurface last', () => {
  const { viewer } = setup()
  const { reader } = viewer
  const components = { version: '1.0', updateComponents: { surfaceId: 'sprint', components: [] } }
  assert.equal(
    reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 0, messages: [components, components] }).ok,
    false,
  )
  const ends = { version: '1.0', deleteSurface: { surfaceId: 'sprint' } }
  assert.equal(
    reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 0, messages: [ends, update('/x', 1)] }).ok,
    false,
  )
  assert.equal(reader.surfaceId, 'sprint')
})

test('the worker’s update goes to its own copy first, so a path that holds another item in what is drawn still applies', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: BOARD,
    data: {
      lanes: [
        {
          id: 'todo',
          title: 'To do',
          total: 2,
          cards: [
            { id: 'x', title: 'Ex', meta: { estimate: 1 } },
            { id: 'b', title: 'Beta', meta: { estimate: 1 } },
          ],
        },
        { id: 'doing', title: 'Doing', total: 1, cards: [{ id: 'a', title: 'Alpha', meta: 'none' }] },
      ],
    },
    onAction: applyMove,
  })
  const viewer = worker.connect()
  const { reader } = viewer
  // Drawn, todo is now x, a, b: the worker's /lanes/0/cards/1 is b, but what is drawn there is a, whose meta is text.
  move(reader, 'a', 'todo', 1)
  worker.update('/lanes/0/cards/1/meta/estimate', 3)
  viewer.deliverDown()
  assert.ok(
    viewer.received.every((each) => each.ok),
    JSON.stringify(viewer.received),
  )
  assert.deepEqual(drawn(reader).todo!.cards, ['x', 'a', 'b'])
  assert.deepEqual(reader.read('/lanes/0/cards/2/meta'), { estimate: 3 })
  viewer.settle()
  assert.deepEqual(reader.read('/lanes/0/cards'), worker.read('/lanes/0/cards'))
})

/** A worker's move that finds the card in whichever lane holds it, and refuses a move into the lane `closed`. */
function moveAnywhere(closed: string) {
  return (action: SurfaceActionMessage['action'], model: FakeModel): string | void => {
    const move = action.context.$event as { cardId: string; toLaneId: string; index: number }
    if (move.toLaneId === closed) return `The lane ${closed} takes no cards now.`
    const all = model.read('/lanes') as ReturnType<typeof lanes>
    const from = all.findIndex((lane) => lane.cards.some((each) => each.id === move.cardId))
    const to = all.findIndex((lane) => lane.id === move.toLaneId)
    if (from < 0 || to < 0) return 'That card is gone.'
    const card = all[from]!.cards.find((each) => each.id === move.cardId)!
    all[from]!.cards = all[from]!.cards.filter((each) => each.id !== move.cardId)
    all[to]!.cards.splice(move.index, 0, card)
    model.write('/lanes', all)
  }
}

const threeLanes = () => [
  ...lanes(),
  { id: 'done', title: 'Done', total: 0, cards: [] as { id: string; title: string }[] },
]

test('a card moved twice, with the first move refused, stays where the second move put it', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: BOARD,
    data: { lanes: threeLanes() },
    onAction: moveAnywhere('doing'),
  })
  const viewer = worker.connect()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  move(reader, 'a', 'done', 0)
  viewer.deliverUp(1)
  viewer.deliverDown()
  assert.deepEqual(viewer.refusals, ['The lane doing takes no cards now.'])
  assert.deepEqual(reader.pendingEdits, [2])
  assert.deepEqual(drawn(reader).done!.cards, ['a'], 'the second move is found from the lane that the card is in')
  viewer.settle()
  assert.deepEqual(drawn(reader).done!.cards, ['a'])
  assert.deepEqual(drawn(reader).todo!.cards, ['b'])
})

test('a card that the worker moves elsewhere while this viewer’s move waits is still moved by it', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: BOARD,
    data: { lanes: threeLanes() },
    onAction: moveAnywhere('none'),
  })
  const viewer = worker.connect()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  // Another viewer moved the card to Done before the worker saw this move.
  const all = worker.read('/lanes') as ReturnType<typeof threeLanes>
  all[2]!.cards = [all[0]!.cards.shift()!]
  worker.update('/lanes', all)
  viewer.deliverDown()
  assert.deepEqual(reader.pendingEdits, [1])
  assert.deepEqual(drawn(reader).doing!.cards, ['a', 'c'])
  assert.deepEqual(drawn(reader).done!.cards, [])
  viewer.settle()
  assert.deepEqual(drawn(reader).doing!.cards, ['a', 'c'])
})

test('a move lands before the card drawn at its place, which hidden items in the data do not shift', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: [...BOARD.slice(0, 2), { ...BOARD[2], visible: { '@path': 'shown' } }],
    data: {
      lanes: [
        {
          id: 'todo',
          title: 'To do',
          cards: [
            { id: 'h', title: 'Hidden', shown: false },
            { id: 'a', title: 'Alpha', shown: true },
            { id: 'b', title: 'Beta', shown: true },
          ],
        },
        { id: 'doing', title: 'Doing', cards: [{ id: 'c', title: 'Gamma', shown: true }] },
      ],
    },
  })
  const viewer = worker.connect()
  const { reader } = viewer
  assert.deepEqual(drawn(reader).todo!.cards, ['a', 'b'])
  move(reader, 'c', 'todo', 1)
  assert.deepEqual(drawn(reader).todo!.cards, ['a', 'c', 'b'], 'between Alpha and Beta, as it was dropped')
  assert.deepEqual((viewer.up[0]!.message as SurfaceActionMessage).action.context.$event, {
    cardId: 'c',
    fromLaneId: 'doing',
    toLaneId: 'todo',
    index: 1,
    beforeCardId: 'b',
  })
  move(reader, 'a', 'doing', 1)
  assert.equal(
    ((viewer.up[1]!.message as SurfaceActionMessage).action.context.$event as { beforeCardId: unknown }).beforeCardId,
    null,
  )
  assert.deepEqual(drawn(reader).doing!.cards, ['a'])
})

test('a write inside a moved card reaches the worker’s copy, so the next update does not erase it', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: [
      ...BOARD.slice(0, 2),
      { ...BOARD[2], children: ['actions'] },
      { id: 'actions', component: 'Menu', label: 'Actions', children: ['flag'] },
      {
        id: 'flag',
        component: 'MenuItem',
        label: 'Flag',
        onSelect: { functionCall: { '@call': 'set', args: { path: 'flagged', value: true } } },
      },
    ],
    data: { lanes: lanes() },
    onAction: applyMove,
  })
  const viewer = worker.connect()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  const card = (board(reader).children[1] as ComponentNode).children[0] as ComponentNode
  assert.equal(card.props.id, 'a')
  const item = (card.children[0] as ComponentNode).children[0] as ComponentNode
  reader.dispatch((item.props.onSelect as { $callback: string }).$callback, [])
  assert.equal(reader.read('/lanes/1/cards/0/flagged'), true)
  // The worker renames a lane before it has seen the move: the replay keeps the flag.
  worker.update('/lanes/0/title', 'Backlog')
  viewer.deliverDown()
  assert.deepEqual(drawn(reader).doing!.cards, ['a', 'c'])
  assert.equal(reader.read('/lanes/1/cards/0/flagged'), true)
})

test('while a move waits, an update copies only what changed into what is drawn, not the whole model', () => {
  const worker = createFakeWorker({
    surface: 'sprint',
    components: BOARD,
    data: {
      lanes: lanes(),
      archive: Array.from({ length: 2000 }, (_, index) => ({ id: index, title: `Old ${index}` })),
    },
    onAction: applyMove,
  })
  const viewer = worker.connect()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  const archive = reader.read('/archive')
  worker.update('/lanes/0/title', 'Backlog')
  viewer.deliverDown()
  assert.deepEqual(drawn(reader).doing!.cards, ['a', 'c'])
  assert.equal(reader.read('/archive'), archive, 'the archive was not copied again')
})

test('an envelope that would make the surface’s data larger than the limit is refused, and nothing changes', () => {
  const { viewer } = setup()
  const { reader } = viewer
  const big = 'x'.repeat(300 * 1024)
  assert.ok(reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 0, messages: [update('/one', big)] }).ok)
  const result = reader.receive({ surface: 'sprint', revision: 3, appliedEdit: 0, messages: [update('/two', big)] })
  assert.equal(result.ok, false)
  assert.match((result as { error: string }).error, /larger than BuildDog holds: at most 512 KiB/u)
  assert.equal(reader.read('/two'), undefined)
  assert.equal(reader.revision, 2)
})

test('an answer to an action that this viewer never sent, or one that goes back, is refused and changes nothing', () => {
  const { viewer } = setup()
  const { reader } = viewer
  const ahead = reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 1, messages: [update('/x', 1)] })
  assert.deepEqual(ahead, { ok: false, error: 'This message answers action 1, and this viewer has sent none.' })
  assert.equal(reader.read('/x'), undefined)
  move(reader, 'a', 'doing', 0)
  move(reader, 'b', 'doing', 0)
  assert.equal(reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 2, refused: 'No.' }).ok, true)
  const back = reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 1 })
  assert.deepEqual(back, {
    ok: false,
    error: 'This message answers action 1, and the worker has already answered actions up to 2.',
  })
  assert.equal(reader.receive({ surface: 'sprint', revision: 2, appliedEdit: -1 }).ok, false)
})

test('a refusal is given back only by the envelope that answers its action first', () => {
  const { viewer } = setup()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  assert.deepEqual(reader.receive({ surface: 'sprint', revision: 1, appliedEdit: 1, refused: 'No.' }), {
    ok: true,
    refused: 'No.',
  })
  assert.deepEqual(reader.receive({ surface: 'sprint', revision: 2, appliedEdit: 1, refused: 'No.' }), { ok: true })
})

test('an envelope whose messages are refused still answers the action, so a refused move goes back with its sentence', () => {
  const { viewer } = setup()
  const { reader } = viewer
  move(reader, 'a', 'doing', 0)
  const result = reader.receive({
    surface: 'sprint',
    revision: 2,
    appliedEdit: 1,
    refused: 'Only a lead moves cards.',
    messages: [{ version: '0.9' }],
  })
  assert.equal(result.ok, false)
  assert.equal(result.refused, 'Only a lead moves cards.')
  assert.deepEqual(reader.pendingEdits, [])
  assert.deepEqual(drawn(reader).todo!.cards, ['a', 'b'])
  assert.equal(reader.revision, 1, 'the revision of messages that were not applied is not taken')
})

/** A reader holding the board, whose `send` is the test's. */
function boardReader(send: (up: SurfaceUp, reader: SurfaceReader) => void): SurfaceReader {
  const reader: SurfaceReader = createSurfaceReader({ send: (up) => send(up, reader) })
  const created = reader.receive({
    surface: 'sprint',
    revision: 1,
    appliedEdit: 0,
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'sprint',
          catalogId: 'builddog/catalog/8',
          components: BOARD,
          dataModel: { lanes: lanes() },
        },
      },
    ],
  })
  assert.ok(created.ok)
  return reader
}

test('a move whose send fails is let go and drawn where the data says, and its number is used up', () => {
  const numbers: number[] = []
  let failing = true
  const reader = boardReader((up) => {
    numbers.push(up.edit)
    if (failing) throw new Error('the connection is closed')
  })
  move(reader, 'a', 'doing', 0)
  assert.deepEqual(reader.pendingEdits, [])
  const view = reader.view()
  assert.ok(view.ok && view.warnings.some((each) => each.includes('could not be sent: the connection is closed')))
  failing = false
  reader.receive({ surface: 'sprint', revision: 1, appliedEdit: 0 })
  assert.deepEqual(drawn(reader).todo!.cards, ['a', 'b'])
  move(reader, 'a', 'doing', 0)
  assert.deepEqual(numbers, [1, 2])
  assert.deepEqual(reader.pendingEdits, [2])
})

test('a host that answers at once, from inside send, finds the reader between actions', () => {
  const reader = boardReader((up, held) => {
    // An in-process worker applies the move and answers before send returns.
    const move = (up.message as SurfaceActionMessage).action.context.$event as { cardId: string }
    const result = held.receive({
      surface: 'sprint',
      revision: 2,
      appliedEdit: up.edit,
      messages: [
        update(
          '/lanes/0/cards',
          lanes()[0]!.cards.filter((card) => card.id !== move.cardId),
        ),
        update('/lanes/1/cards', [lanes()[0]!.cards[0], ...lanes()[1]!.cards]),
      ],
    })
    assert.ok(result.ok)
  })
  // The window draws on every change, so the answer is drawn while the reader is still in dispatch.
  const stop = reader.subscribe(() => void reader.view())
  move(reader, 'a', 'doing', 0)
  stop()
  assert.deepEqual(reader.pendingEdits, [])
  assert.deepEqual(drawn(reader).doing!.cards, ['a', 'c'])
})
