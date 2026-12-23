// One door merged from several servers (merge.ts, and
// docs/decisions/0002-one-door-for-each-extension.md). Each server here is a
// small fake that holds one viewer's data, answers each action at once, and
// sends the writes back, so that a test reads what every server heard and
// what the merged tree draws.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ComponentNode } from '../../extension-sdk/src/components/tree.js'
import type { StudioSurfacePush, StudioSurfaceUp } from '../../studio-protocol/src/public.js'
import { createMergedDoorSession, MERGED_AWAY_PROP, type MergedDoorServer } from '../src/merge.js'
import { createSurfaceSession, type SurfaceChannel, type SurfacePanelSession } from '../src/session.js'

const SURFACE = 'door'

/** A board like the Sprint Engine's: two lanes, a pick-up switch, an add field, a button for each project and a drawer. */
const LAYOUT = [
  { id: 'root', component: 'Stack', children: ['draft', 'pickUp', 'add', 'board', 'drawer'] },
  {
    id: 'draft',
    component: 'Input',
    label: 'Add a task',
    value: { '@path': '/view/draft' },
    onSubmit: { event: { name: 'task.add', context: { project: { '@path': '/view/addProject' } } } },
  },
  {
    id: 'pickUp',
    component: 'Switch',
    label: 'Agents pick up ready tasks',
    checked: { '@path': '/view/pickUp' },
    onChange: { event: { name: 'settings.pickUp' } },
  },
  { id: 'add', component: 'Row', children: { componentId: 'project', path: '/projects', key: 'value' } },
  {
    id: 'project',
    component: 'Button',
    text: { '@path': 'label' },
    onPress: {
      event: { name: 'task.add', context: { project: { '@path': 'value' }, title: { '@path': '/view/draft' } } },
    },
  },
  {
    id: 'board',
    component: 'Board',
    label: 'Tasks',
    onMove: { event: { name: 'board.move' } },
    children: ['todo', 'done'],
  },
  {
    id: 'todo',
    component: 'Lane',
    laneId: 'todo',
    title: 'To do',
    count: { '@path': '/view/counts/todo' },
    children: { componentId: 'card', path: '/lanes/todo', key: 'id' },
  },
  {
    id: 'done',
    component: 'Lane',
    laneId: 'done',
    title: 'Done',
    count: { '@path': '/view/counts/done' },
    children: { componentId: 'card', path: '/lanes/done', key: 'id' },
  },
  {
    id: 'card',
    component: 'BoardCard',
    cardId: { '@path': 'id' },
    title: { '@path': 'title' },
    draggable: true,
    onPress: { event: { name: 'task.open', context: { id: { '@path': 'id' } } } },
  },
  {
    id: 'drawer',
    component: 'Drawer',
    title: { '@path': '/view/title' },
    open: { '@path': '/view/drawer' },
    onClose: { event: { name: 'drawer.close' } },
    children: ['detail'],
  },
  {
    id: 'detail',
    component: 'Button',
    text: 'Archive',
    onPress: { event: { name: 'task.archive', context: { id: { '@path': '/view/open' } } } },
  },
]

const MERGE = { lists: ['/lanes/*', '/projects'], sum: ['/view/counts/*'], rows: ['*'] }

type Card = { id: string; title: string }
type Data = {
  lanes: { todo: Card[]; done: Card[] }
  projects: { value: string; label: string }[]
  nav: {
    items: { id: string; label: string; detail?: string; progress?: { done: number; remaining: number } }[]
    create?: { label: string }
  }
  view: Record<string, unknown>
}

function boardData(cards: { todo: Card[]; done?: Card[] }, projects: string[]): Data {
  const lanes = { todo: cards.todo, done: cards.done ?? [] }
  return {
    lanes,
    projects: projects.map((name) => ({ value: name, label: name })),
    nav: {
      items: [
        {
          id: '*',
          label: 'All projects',
          detail: `${lanes.todo.length} to do`,
          progress: { done: lanes.done.length, remaining: lanes.todo.length },
        },
        ...projects.map((name) => ({ id: `p:${name}`, label: name })),
      ],
      create: { label: 'New feature' },
    },
    view: {
      draft: '',
      pickUp: false,
      drawer: false,
      title: 'Sprint Engine',
      open: '',
      counts: { todo: lanes.todo.length, done: lanes.done.length },
      nav: { selected: '*' },
      addProject: projects[0] ?? '',
    },
  }
}

type Heard = { name: string; context: Record<string, unknown> }

/** A server with one viewer, which answers every action at once with the writes that its handler makes. */
function fakeServer(options: {
  data: Data
  layout?: unknown[]
  onAction?: (
    action: Heard,
    write: (path: string, value: unknown) => void,
    read: (path: string) => unknown,
  ) => string | void
}) {
  let data = structuredClone(options.data) as Record<string, unknown>
  let viewer = 0
  let push: ((payload: StudioSurfacePush) => void) | null = null
  let end: ((message: string | null) => void) | null = null
  let revision = 1
  let applied = 0
  const heard: Heard[] = []
  const read = (path: string): unknown =>
    path
      .split('/')
      .filter(Boolean)
      .reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], data)
  const writeAt = (path: string, value: unknown) => {
    const keys = path.split('/').filter(Boolean)
    let at = data
    for (const key of keys.slice(0, -1)) at = (at[key] ??= {}) as Record<string, unknown>
    at[keys.at(-1)!] = value
  }
  const snapshot = () => ({
    surface: SURFACE,
    revision,
    appliedEdit: 0,
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: SURFACE,
          catalogId: 'builddog/catalog/9',
          components: structuredClone(options.layout ?? LAYOUT),
          dataModel: structuredClone(data),
        },
      },
    ],
  })
  const channel: SurfaceChannel = {
    subscribe(_args, on) {
      viewer += 1
      applied = 0
      push = on.onPayload
      end = on.onEnd
      on.onPayload({ type: 'down', viewer: `v${viewer}`, down: snapshot() } as StudioSurfacePush)
      return () => {
        push = null
      }
    },
    act(_viewer, up: StudioSurfaceUp) {
      const action = (up.message as { action: { name: string; context: Record<string, unknown> } }).action
      heard.push({ name: action.name, context: action.context })
      const writes: { path: string; value: unknown }[] = []
      const refused = options.onAction?.(
        { name: action.name, context: action.context },
        (path, value) => {
          writeAt(path, value)
          writes.push({ path, value })
        },
        read,
      )
      revision += 1
      push?.({
        type: 'down',
        viewer: `v${viewer}`,
        down: {
          surface: SURFACE,
          revision,
          appliedEdit: (applied = up.edit),
          ...(typeof refused === 'string' ? { refused } : {}),
          messages: writes.map((write) => ({
            version: '1.0',
            updateDataModel: { surfaceId: SURFACE, path: write.path, value: structuredClone(write.value) },
          })),
        },
      } as StudioSurfacePush)
      return Promise.resolve()
    },
  }
  return {
    heard,
    channel,
    session: (): SurfacePanelSession =>
      createSurfaceSession({
        channel,
        openUrl: () => undefined,
        openChat: () => false,
        quoteInChat: () => false,
        openFile: () => false,
        words: {
          actionTooLarge: 'big',
          tooLarge: 'big',
          ended: 'ended',
          unreadable: 'unreadable',
          chatNotHere: 'no',
          chatItemNotHere: 'no',
          quoteTooLong: 'long',
        },
        commandId: () => 'c',
      }),
    /** The worker changes the data itself, as it does when an agent changes a task. */
    update(path: string, value: unknown) {
      writeAt(path, value)
      revision += 1
      push?.({
        type: 'down',
        viewer: `v${viewer}`,
        down: {
          surface: SURFACE,
          revision,
          // The newest edit that this server answered: a worker's own change does not take one back.
          appliedEdit: applied,
          messages: [{ version: '1.0', updateDataModel: { surfaceId: SURFACE, path, value: structuredClone(value) } }],
        },
      } as StudioSurfacePush)
    },
    /** The server goes away: the subscription says so. */
    away() {
      push?.({ type: 'unavailable', message: 'The machine is out of reach.' } as StudioSurfacePush)
    },
    ended() {
      end?.(null)
    },
    reset(next: Data) {
      data = structuredClone(next) as Record<string, unknown>
    },
  }
}

/** A worker's handler like the board's: opening a task fills the drawer, and the switch is kept. */
function boardWorker(name: string) {
  return (action: Heard, write: (path: string, value: unknown) => void, read: (path: string) => unknown) => {
    if (action.name === 'task.open') {
      write('/view/open', action.context.id)
      write('/view/title', `${name} ${String(action.context.id)}`)
      write('/view/drawer', true)
    }
    if (action.name === 'drawer.close') write('/view/drawer', false)
    if (action.name === 'task.add') {
      const todo = read('/lanes/todo') as Card[]
      const title = String(action.context.title ?? action.context.$event ?? '')
      const id = `t${todo.length + 10}`
      write('/lanes/todo', [...todo, { id, title }])
      write('/view/counts/todo', todo.length + 1)
      write('/view/draft', '')
    }
    if (action.name === 'board.move') {
      const move = action.context.$event as { cardId: string; toLaneId: 'todo' | 'done'; index: number }
      const lanes = read('/lanes') as Data['lanes']
      const from = lanes.todo.some((card) => card.id === move.cardId) ? 'todo' : 'done'
      const card = lanes[from].find((each) => each.id === move.cardId)!
      const next = { ...lanes, [from]: lanes[from].filter((each) => each.id !== move.cardId) }
      next[move.toLaneId] = [...next[move.toLaneId]]
      next[move.toLaneId].splice(move.index, 0, card)
      write('/lanes', next)
    }
  }
}

function tree(session: SurfacePanelSession): ComponentNode {
  const view = session.state().view
  assert.ok(view?.ok, view && !view.ok ? view.error : 'no view')
  return view.tree as ComponentNode
}

function find(node: ComponentNode, predicate: (node: ComponentNode) => boolean): ComponentNode | null {
  if (predicate(node)) return node
  for (const child of node.children)
    if (typeof child === 'object' && child && 'children' in child) {
      const found = find(child as ComponentNode, predicate)
      if (found) return found
    }
  return null
}

const byId = (id: string) => (node: ComponentNode) => node.key === id
const callback = (node: ComponentNode | null, prop: string): string =>
  (node?.props[prop] as { $callback: string }).$callback

/** Each lane's count and cards, as the merged tree draws them. */
function lanes(session: SurfacePanelSession): Record<string, { count: unknown; cards: string[] }> {
  const board = find(tree(session), byId('board'))!
  return Object.fromEntries(
    board.children.map((child) => {
      const lane = child as ComponentNode
      return [
        String(lane.props.id),
        { count: lane.props.count, cards: lane.children.map((card) => String((card as ComponentNode).props.title)) },
      ]
    }),
  )
}

function cardOf(session: SurfacePanelSession, title: string): ComponentNode {
  return find(tree(session), (node) => node.type === 'BoardCard' && node.props.title === title)!
}

const words = { onMachine: (label: string, machine: string) => `${label} on ${machine}` }

function twoMachines(options: { merge?: typeof MERGE | null; layoutB?: unknown[] } = {}) {
  const a = fakeServer({
    data: boardData(
      {
        todo: [
          { id: 't1', title: 'A one' },
          { id: 't2', title: 'A two' },
        ],
      },
      ['builddog'],
    ),
    onAction: boardWorker('mac-mini'),
  })
  const b = fakeServer({
    data: boardData({ todo: [{ id: 't1', title: 'B one' }], done: [{ id: 't2', title: 'B two' }] }, ['website']),
    ...(options.layoutB ? { layout: options.layoutB } : {}),
    onAction: boardWorker('dev-macbook-air'),
  })
  const warnings: string[] = []
  const servers: MergedDoorServer[] = [
    { key: 'local', name: 'mac-mini', session: a.session(), own: true },
    { key: 'tailnet:air', name: 'dev-macbook-air', session: b.session() },
  ]
  const merged = createMergedDoorSession(
    { merge: options.merge === undefined ? MERGE : options.merge, words, warn: (line) => warnings.push(line) },
    servers,
  )
  return { a, b, merged, warnings, servers }
}

test('one door shows the items of both machines, two t1s apart, with the counts added up', () => {
  const { merged } = twoMachines()
  assert.deepEqual(lanes(merged), {
    todo: { count: 3, cards: ['A one', 'A two', 'B one'] },
    done: { count: 1, cards: ['B two'] },
  })
  const ids = find(tree(merged), byId('todo'))!.children.map((card) => String((card as ComponentNode).props.id))
  assert.equal(new Set(ids).size, 3, 'every card has an id of its own')
  const keys = find(tree(merged), byId('todo'))!.children.map((card) => (card as ComponentNode).key)
  assert.equal(new Set(keys).size, 3, 'every card has a key of its own')
})

test("a press on a card goes to that card's server alone, and the drawer is drawn from there", () => {
  const { a, b, merged } = twoMachines()
  const card = cardOf(merged, 'B one')
  merged.dispatch(callback(card, 'onPress'), [], { gesture: true })
  assert.deepEqual(
    b.heard.map((each) => [each.name, each.context.id]),
    [['task.open', 't1']],
  )
  assert.equal(a.heard.length, 0)
  const drawer = find(tree(merged), byId('drawer'))!
  assert.equal(drawer.props.open, true)
  assert.equal(drawer.props.title, 'dev-macbook-air t1')
  // A press inside the drawer goes to the server that drew it.
  merged.dispatch(callback(find(drawer, byId('detail')), 'onPress'), [], { gesture: true })
  assert.deepEqual(b.heard.at(-1), { name: 'task.archive', context: { id: 't1' } })
  assert.equal(a.heard.length, 0)
  // Closing it closes it on every server.
  merged.dispatch(callback(find(tree(merged), byId('drawer')), 'onClose'), [])
  assert.equal(find(tree(merged), byId('drawer'))?.props.open, false)
  assert.deepEqual(
    a.heard.map((each) => each.name),
    ['drawer.close'],
  )
})

test("a task opened on another server closes the first server's, so that one task is open at a time", () => {
  const { a, b, merged } = twoMachines()
  merged.dispatch(callback(cardOf(merged, 'A one'), 'onPress'), [])
  assert.deepEqual(
    a.heard.map((each) => each.name),
    ['task.open'],
  )
  assert.equal(b.heard.length, 0)
  merged.dispatch(callback(cardOf(merged, 'B one'), 'onPress'), [])
  assert.deepEqual(
    a.heard.map((each) => each.name),
    ['task.open', 'drawer.close'],
  )
  assert.deepEqual(
    b.heard.map((each) => each.name),
    ['task.open'],
  )
  const drawer = find(tree(merged), byId('drawer'))!
  assert.equal(drawer.props.open, true)
  assert.equal(drawer.props.title, 'dev-macbook-air t1')
})

test('a press outside the joined items goes to every server, and only the lead gets the gesture', () => {
  const { a, b, merged } = twoMachines()
  const toggle = find(tree(merged), byId('pickUp'))!
  merged.dispatch(callback(toggle, 'onChange'), [true], { gesture: true, edit: 1 })
  assert.deepEqual(
    a.heard.map((each) => each.name),
    ['settings.pickUp'],
  )
  assert.deepEqual(
    b.heard.map((each) => each.name),
    ['settings.pickUp'],
  )
  assert.equal(find(tree(merged), byId('pickUp'))!.props.checked, true)
  assert.equal(find(tree(merged), byId('pickUp'))!.props.$edit, 1)
})

test('a door-wide control shows the value that a server wrote last', () => {
  const { a, b, merged } = twoMachines()
  const field = find(tree(merged), byId('draft'))!
  merged.dispatch(callback(field, 'onChange'), ['Write the docs'], { edit: 1 })
  assert.equal(find(tree(merged), byId('draft'))!.props.value, 'Write the docs')
  // There is a button for every machine's projects, and pressing one adds the task on that machine alone.
  const row = find(tree(merged), byId('add'))!
  assert.deepEqual(
    row.children.map((item) => (item as ComponentNode).children[0]),
    ['builddog', 'website'],
  )
  const website = row.children.find((item) => (item as ComponentNode).children[0] === 'website') as ComponentNode
  merged.dispatch(callback(website, 'onPress'), [], { gesture: true })
  assert.equal(a.heard.length, 0)
  assert.deepEqual(b.heard.at(-1), { name: 'task.add', context: { project: 'website', title: 'Write the docs' } })
  assert.deepEqual(lanes(merged).todo, { count: 4, cards: ['A one', 'A two', 'B one', 'Write the docs'] })
  // The machine that added the task emptied its field, and the door shows that.
  assert.equal(find(tree(merged), byId('draft'))!.props.value, '')
})

test("a card's move goes to its own server, at its place among that server's cards", () => {
  const { a, b, merged } = twoMachines()
  const board = find(tree(merged), byId('board'))!
  const card = cardOf(merged, 'B one')
  // Dropped at the top of Done, above B's own "B two".
  merged.dispatch(
    callback(board, 'onMove'),
    [{ cardId: card.props.id, fromLaneId: 'todo', toLaneId: 'done', index: 0 }],
    { edit: 1 },
  )
  assert.equal(a.heard.length, 0)
  const moved = b.heard.at(-1)!
  assert.equal(moved.name, 'board.move')
  assert.deepEqual(
    { ...(moved.context.$event as object) },
    { cardId: 't1', fromLaneId: 'todo', toLaneId: 'done', index: 0, beforeCardId: 't2' },
  )
  assert.deepEqual(lanes(merged), {
    todo: { count: 3, cards: ['A one', 'A two'] },
    done: { count: 1, cards: ['B one', 'B two'] },
  })
})

test('a move dropped among another machine’s cards lands after its own server’s cards before that place', () => {
  const { a, b, merged } = twoMachines()
  const board = find(tree(merged), byId('board'))!
  // "B one" dropped at index 1 of To do, between A's cards: none of B's cards is before it there.
  merged.dispatch(callback(board, 'onMove'), [
    { cardId: cardOf(merged, 'B one').props.id, fromLaneId: 'todo', toLaneId: 'todo', index: 1 },
  ])
  assert.equal(a.heard.length, 0)
  assert.equal((b.heard.at(-1)!.context.$event as { index: number }).index, 0)
})

test("the sidebar shows the whole door's rows once, and each machine's rows under its name", () => {
  const { a, b, merged } = twoMachines()
  const nav = merged.state().nav!
  assert.deepEqual(
    nav.items.map((row) => [row.label, row.section ?? null, row.detail ?? null]),
    [
      ['All projects', null, null],
      ['builddog', 'mac-mini', null],
      ['website', 'dev-macbook-air', null],
    ],
  )
  // The whole door's row counts the work of both machines.
  assert.deepEqual(nav.items[0]!.progress, { done: 1, inReview: 0, inProgress: 0, remaining: 3 })
  assert.equal(nav.selected, '*')
  assert.deepEqual(nav.create, { label: 'New feature' })
  // Choosing one machine's row shows that machine's surface alone.
  const website = nav.items.find((row) => row.label === 'website')!
  merged.navigate('nav.select', { id: website.id })
  assert.deepEqual(b.heard.at(-1), { name: 'nav.select', context: { id: 'p:website' } })
  assert.equal(a.heard.length, 0)
  assert.deepEqual(lanes(merged), { todo: { count: 1, cards: ['B one'] }, done: { count: 1, cards: ['B two'] } })
  assert.equal(merged.state().nav!.selected, website.id)
  // Choosing the whole door's row goes to every server, and the door is merged again.
  merged.navigate('nav.select', { id: '*' })
  assert.deepEqual(a.heard.at(-1), { name: 'nav.select', context: { id: '*' } })
  assert.deepEqual(b.heard.at(-1), { name: 'nav.select', context: { id: '*' } })
  assert.equal(lanes(merged).todo.cards.length, 3)
  assert.equal(merged.state().nav!.selected, '*')
})

test('a server whose layout differs is left out, and the log says why', () => {
  const changed = LAYOUT.map((each) => (each.id === 'todo' ? { ...each, title: 'Backlog' } : each))
  const { merged, warnings } = twoMachines({ layoutB: changed })
  assert.deepEqual(lanes(merged).todo.cards, ['A one', 'A two'])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /dev-macbook-air is left out, since its layout differs from the one on mac-mini/u)
})

test('a server that is away keeps its last items, dimmed and without presses', () => {
  const { b, merged } = twoMachines()
  b.away()
  const card = cardOf(merged, 'B one')
  assert.equal(card.props[MERGED_AWAY_PROP], true)
  assert.equal(card.props.onPress, undefined)
  assert.equal(card.props.draggable, false)
  assert.equal(cardOf(merged, 'A one').props[MERGED_AWAY_PROP], undefined)
  assert.equal(merged.state().unavailable, null)
})

test('a server that the client stops reaching keeps its last items, dimmed', () => {
  const { merged, servers } = twoMachines()
  merged.setServers([servers[0]!])
  assert.equal(cardOf(merged, 'B one').props[MERGED_AWAY_PROP], true)
  assert.equal(lanes(merged).todo.count, 3)
})

test('the lead is the first to answer when the client’s own machine has no door', () => {
  const b = fakeServer({ data: boardData({ todo: [{ id: 't1', title: 'B one' }] }, ['website']) })
  const c = fakeServer({ data: boardData({ todo: [{ id: 't1', title: 'C one' }] }, ['notes']) })
  const merged = createMergedDoorSession({ merge: MERGE, words }, [
    { key: 'tailnet:air', name: 'dev-macbook-air', session: b.session() },
    { key: 'relay:air.ubuntu', name: 'Ubuntu', session: c.session() },
  ])
  assert.deepEqual(lanes(merged).todo.cards, ['B one', 'C one'])
})

test('a door that declares no merge is one door: each machine’s rows, and the chosen machine’s surface', () => {
  const { a, b, merged } = twoMachines({ merge: null })
  const nav = merged.state().nav!
  assert.deepEqual(
    nav.items.map((row) => [row.label, row.section]),
    [
      ['All projects', 'mac-mini'],
      ['builddog', 'mac-mini'],
      ['All projects', 'dev-macbook-air'],
      ['website', 'dev-macbook-air'],
    ],
  )
  assert.deepEqual(lanes(merged).todo.cards, ['A one', 'A two'])
  // A press goes to the machine that is drawn.
  merged.dispatch(callback(find(tree(merged), byId('pickUp')), 'onChange'), [true])
  assert.equal(a.heard.length, 1)
  assert.equal(b.heard.length, 0)
  const theirs = nav.items[2]!
  merged.navigate('nav.select', { id: theirs.id })
  assert.deepEqual(b.heard.at(-1), { name: 'nav.select', context: { id: '*' } })
  assert.deepEqual(lanes(merged).todo.cards, ['B one'])
})

test('with one server, the door is that server’s surface as it drew it', () => {
  const a = fakeServer({ data: boardData({ todo: [{ id: 't1', title: 'A one' }] }, ['builddog']) })
  const merged = createMergedDoorSession({ merge: MERGE, words }, [
    { key: 'local', name: 'mac-mini', session: a.session(), own: true },
  ])
  const card = cardOf(merged, 'A one')
  assert.equal(card.props.id, 't1')
  assert.equal(card.key, 't1')
  assert.deepEqual(
    merged.state().nav!.items.map((row) => row.id),
    ['*', 'p:builddog'],
  )
  merged.navigate('nav.select', { id: 'p:builddog' })
  assert.deepEqual(a.heard.at(-1), { name: 'nav.select', context: { id: 'p:builddog' } })
  merged.dispatch(callback(card, 'onPress'), [])
  assert.equal(a.heard.at(-1)!.name, 'task.open')
})

test('a second server joins an open door, and a change on either is drawn at once', () => {
  const a = fakeServer({ data: boardData({ todo: [{ id: 't1', title: 'A one' }] }, ['builddog']) })
  const b = fakeServer({ data: boardData({ todo: [{ id: 't1', title: 'B one' }] }, ['website']) })
  const own: MergedDoorServer = { key: 'local', name: 'mac-mini', session: a.session(), own: true }
  const merged = createMergedDoorSession({ merge: MERGE, words }, [own])
  assert.deepEqual(lanes(merged).todo.cards, ['A one'])
  merged.setServers([own, { key: 'wsl:Ubuntu', name: 'Ubuntu', session: b.session() }])
  assert.deepEqual(lanes(merged).todo.cards, ['A one', 'B one'])
  b.update('/lanes/todo', [
    { id: 't1', title: 'B one' },
    { id: 't9', title: 'B nine' },
  ])
  b.update('/view/counts/todo', 2)
  assert.deepEqual(lanes(merged).todo, { count: 3, cards: ['A one', 'B one', 'B nine'] })
})

test('a refusal from any server is shown, and the next press leaves it behind', () => {
  const a = fakeServer({ data: boardData({ todo: [] }, ['builddog']) })
  const b = fakeServer({
    data: boardData({ todo: [] }, ['website']),
    onAction: (action) => (action.name === 'settings.pickUp' ? 'Choose the board’s agent first.' : undefined),
  })
  const merged = createMergedDoorSession({ merge: MERGE, words }, [
    { key: 'local', name: 'mac-mini', session: a.session(), own: true },
    { key: 'ssh:build-box', name: 'build-box', session: b.session() },
  ])
  merged.dispatch(callback(find(tree(merged), byId('pickUp')), 'onChange'), [true])
  assert.equal(merged.state().refused, 'Choose the board’s agent first.')
  merged.dispatch(callback(find(tree(merged), byId('draft')), 'onChange'), ['x'])
  assert.equal(merged.state().refused, null)
})

test('closing the merged door closes every server’s session', () => {
  const { merged, servers } = twoMachines()
  let closed = 0
  for (const server of servers) {
    const close = server.session.close
    server.session.close = () => {
      closed += 1
      close()
    }
  }
  merged.close()
  assert.equal(closed, 2)
})

/** Lets the sessions send what they queued. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Two machines, each with its own projects, and the row that each opens on. */
function machinesWith(options: { a: string[]; b: string[]; bOpensOn?: string }) {
  const a = fakeServer({
    data: boardData({ todo: [{ id: 't1', title: 'A one' }] }, options.a),
    onAction: boardWorker('mac-mini'),
  })
  const bData = boardData({ todo: [{ id: 't1', title: 'B one' }] }, options.b)
  if (options.bOpensOn) bData.view.nav = { selected: options.bOpensOn }
  const b = fakeServer({ data: bData, onAction: boardWorker('dev-macbook-air') })
  const servers: MergedDoorServer[] = [
    { key: 'local', name: 'mac-mini', session: a.session(), own: true },
    { key: 'tailnet:air', name: 'dev-macbook-air', session: b.session() },
  ]
  const merged = createMergedDoorSession({ merge: MERGE, words }, servers)
  return { a, b, merged, servers }
}

test('the door keeps every server on the row that the person chose, and sends it again to one that moves', async () => {
  // The other machine opens on the row that was chosen there last.
  const { b, merged } = machinesWith({ a: ['builddog'], b: ['website'], bOpensOn: 'p:website' })
  await settled()
  assert.deepEqual(b.heard.at(-1), { name: 'nav.select', context: { id: '*' } })
  assert.equal(merged.state().nav!.selected, '*')
  assert.deepEqual(lanes(merged).todo.cards, ['A one', 'B one'])
  // A server that moves to another row by itself is sent the chosen row again, and its items wait until it is there.
  const told = b.heard.length
  b.update('/view/nav/selected', 'p:website')
  await settled()
  assert.equal(b.heard.length, told + 1)
  assert.deepEqual(b.heard.at(-1), { name: 'nav.select', context: { id: '*' } })
  assert.deepEqual(lanes(merged).todo.cards, ['A one', 'B one'])
  assert.equal(merged.state().nav!.selected, '*')
})

test('the door follows the server that the person acted on when it moves to its own row', async () => {
  const { a, b, merged } = machinesWith({ a: ['builddog'], b: ['website'] })
  await settled()
  // "New feature" goes to the lead, which then shows the new feature's project.
  merged.navigate('nav.create', {} as never)
  await settled()
  assert.deepEqual(a.heard.at(-1)?.name, 'nav.create')
  const told = b.heard.length
  a.update('/view/nav/selected', 'p:builddog')
  await settled()
  const builddog = merged.state().nav!.items.find((row) => row.label === 'builddog')!
  assert.equal(merged.state().nav!.selected, builddog.id)
  assert.deepEqual(lanes(merged).todo.cards, ['A one'])
  assert.equal(b.heard.length, told, 'the other machine is not moved')
})

test("a row that two machines list with the same id is each machine's own, and Enter there reaches that machine", () => {
  const { a, b, merged } = machinesWith({ a: ['app'], b: ['app'] })
  const nav = merged.state().nav!
  assert.deepEqual(
    nav.items.map((row) => [row.label, row.section ?? null]),
    [
      ['All projects', null],
      ['app', 'mac-mini'],
      ['app', 'dev-macbook-air'],
    ],
  )
  assert.notEqual(nav.items[1]!.id, nav.items[2]!.id)
  // The two "app" buttons each name their machine.
  const buttons = find(tree(merged), byId('add'))!.children.map((button) => (button as ComponentNode).children[0])
  assert.deepEqual(buttons, ['app on mac-mini', 'app on dev-macbook-air'])
  merged.navigate('nav.select', { id: nav.items[1]!.id })
  assert.deepEqual(a.heard.at(-1), { name: 'nav.select', context: { id: 'p:app' } })
  const told = b.heard.length
  merged.dispatch(callback(find(tree(merged), byId('draft')), 'onSubmit'), ['Same title'])
  assert.equal(a.heard.at(-1)?.name, 'task.add')
  assert.equal(b.heard.length, told, 'the other machine adds nothing')
})

test('a field that only writes its value holds the same words on every server', () => {
  const { a, b, merged, servers } = machinesWith({ a: ['builddog'], b: ['website'] })
  merged.dispatch(callback(find(tree(merged), byId('draft')), 'onChange'), ['Fix login'], { edit: 1 })
  const told = a.heard.length
  // The other machine adds the task and empties its field.
  const website = find(tree(merged), (node) => node.type === 'Button' && node.children[0] === 'website')!
  merged.dispatch(callback(website, 'onPress'), [], { gesture: true })
  assert.equal(b.heard.at(-1)?.context.title, 'Fix login')
  assert.equal(find(tree(merged), byId('draft'))!.props.value, '')
  // The lead's own field is emptied too, so a button there would send no stale words, and the lead heard nothing.
  assert.equal(find(tree(servers[0]!.session), byId('draft'))!.props.value, '')
  assert.equal(a.heard.length, told)
})

test('a server whose subscription starts again on its own remembered row is brought back, not followed', async () => {
  const { b, merged, servers } = machinesWith({ a: ['builddog'], b: ['website'] })
  await settled()
  // The person opens a task of the other machine, which is then the server that they acted on last.
  merged.dispatch(callback(cardOf(merged, 'B one'), 'onPress'), [], { gesture: true })
  await settled()
  // Meanwhile "website" is chosen on that machine itself, and its subscription here starts again.
  const remembered = boardData({ todo: [{ id: 't1', title: 'B one' }] }, ['website'])
  remembered.view.nav = { selected: 'p:website' }
  b.reset(remembered)
  servers[1]!.session.retry()
  await settled()
  assert.equal(merged.state().nav!.selected, '*')
  assert.deepEqual(b.heard.at(-1), { name: 'nav.select', context: { id: '*' } })
  assert.deepEqual(lanes(merged).todo.cards, ['A one', 'B one'])
})

test('a secret saved in a door goes apart from every action, to each server that a press there goes to', async () => {
  const field = (id: string) => ({
    id,
    component: 'SecretField',
    label: 'Key',
    name: 'api',
    sites: ['https://api.example.com'],
    onSaved: { event: { name: 'key.saved' } },
  })
  const layout = [
    { id: 'root', component: 'Stack', children: ['wide', 'rows'] },
    field('wide'),
    { id: 'rows', component: 'Stack', children: { componentId: 'row', path: '/projects', key: 'value' } },
    field('row'),
  ]
  const saved: Record<string, string[]> = { a: [], b: [] }
  let refuses = false
  const server = (name: 'a' | 'b') => {
    const made = fakeServer({ data: boardData({ todo: [] }, [`p${name}`]), layout })
    made.channel.secrets = {
      supported: () => true,
      save: async (_viewer, secret) => {
        if (refuses && name === 'b') throw Object.assign(new Error('Not here.'), { code: 'conflict' })
        saved[name]!.push(secret.value)
      },
    }
    return made
  }
  const [a, b] = [server('a'), server('b')]
  const door = createMergedDoorSession({ merge: MERGE, words }, [
    { key: 'a', name: 'studio', session: a.session(), own: true },
    { key: 'b', name: 'mini', session: b.session() },
  ])
  const secret = { name: 'api', sites: ['https://api.example.com'], value: 'made-up-value-93471' }
  assert.equal(door.savesSecrets(), true)
  assert.deepEqual(await door.saveSecret(callback(find(tree(door), byId('wide')), 'onSaved'), secret), { ok: true })
  assert.deepEqual(saved, { a: [secret.value], b: [secret.value] })
  assert.deepEqual([a.heard, b.heard], [[{ name: 'key.saved', context: {} }], [{ name: 'key.saved', context: {} }]])

  const rows = find(tree(door), byId('rows'))!.children as ComponentNode[]
  await door.saveSecret(callback(rows[1]!, 'onSaved'), secret)
  assert.deepEqual([saved.a!.length, saved.b!.length], [1, 2], 'an item’s field is its own server’s alone')

  refuses = true
  assert.deepEqual(await door.saveSecret(callback(find(tree(door), byId('wide')), 'onSaved'), secret), {
    ok: false,
    message: 'Not here.',
  })
  assert.equal(b.heard.length, 2, 'a panel is not told that a refused value was saved')
  assert.equal(JSON.stringify([a.heard, b.heard]).includes('93471'), false)
  door.close()
})
