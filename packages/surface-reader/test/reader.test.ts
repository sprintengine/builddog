// The reader holds one surface in the client: it applies the worker's A2UI 1.0
// messages, gives the tree the catalogue's checker and the window draw, writes
// a person's edits into its own copy of the data at once, and turns a press on
// an event into one action message for the worker.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ComponentChild, ComponentNode } from '../../extension-sdk/src/components/tree.js'
import { createSurfaceReader, type SurfaceActionMessage, type SurfaceReader } from '../src/index.js'

const CATALOG = 'builddog/catalog/9'
const create = (dataModel: Record<string, unknown> = {}, components: unknown[] = []) => ({
  version: '1.0',
  createSurface: {
    surfaceId: 'board',
    catalogId: CATALOG,
    dataModel,
    ...(components.length > 0 ? { components } : {}),
  },
})
const components = (...list: unknown[]) => ({
  version: '1.0',
  updateComponents: { surfaceId: 'board', components: list },
})
const data = (path: string, value: unknown) => ({
  version: '1.0',
  updateDataModel: { surfaceId: 'board', path, value },
})

function open(...messages: unknown[]): { reader: SurfaceReader; sent: SurfaceActionMessage[] } {
  const sent: SurfaceActionMessage[] = []
  const reader = createSurfaceReader({
    send: (up) => sent.push(up.message as SurfaceActionMessage),
    now: () => Date.UTC(2026, 11, 7),
  })
  const applied = reader.apply(messages)
  assert.ok(applied.ok, applied.ok ? '' : applied.error)
  return { reader, sent }
}

function tree(reader: SurfaceReader): ComponentNode {
  const view = reader.view()
  assert.ok(view.ok, view.ok ? '' : view.error)
  assert.ok(view.ok && view.tree && view.tree.type !== 'Unsupported', 'a tree is drawn')
  return view.tree as ComponentNode
}

/** The first node of a type, found depth first. */
function find(root: ComponentChild, type: string, key?: string): ComponentNode | undefined {
  const pending: ComponentChild[] = [root]
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
    if (typeof next === 'string') continue
    if (next.type === type && (key === undefined || next.key === key)) return next as ComponentNode
    pending.push(...next.children)
  }
  return undefined
}

const callback = (node: ComponentNode | undefined, prop: string): string =>
  (node?.props[prop] as { $callback: string }).$callback

const texts = (node: ComponentNode): string[] =>
  node.children.flatMap((child) => (typeof child === 'string' ? [child] : texts(child as ComponentNode)))

test('a surface becomes the tree the checker draws: text, children by id, and props resolved against the data', () => {
  const { reader } = open(
    create({ title: 'Sprint', count: 3 }),
    components(
      { id: 'root', component: 'Stack', gap: 'sm', children: ['heading', 'count'] },
      { id: 'heading', component: 'Heading', level: 2, text: { '@path': '/title' } },
      {
        id: 'count',
        component: 'Badge',
        tone: 'accent',
        text: { '@call': 'formatString', args: { value: '${/count} open' } },
      },
    ),
  )
  assert.deepEqual(tree(reader), {
    type: 'Stack',
    key: 'root',
    props: { gap: 'sm' },
    children: [
      { type: 'Heading', key: 'heading', props: { level: 2 }, children: ['Sprint'] },
      { type: 'Badge', key: 'count', props: { tone: 'accent' }, children: ['3 open'] },
    ],
  })
  assert.equal(reader.surfaceId, 'board')
})

test('a keyed template keeps each item by its key, through an insert and a reorder', () => {
  const { reader } = open(
    create({
      tasks: [
        { id: 'a', title: 'Alpha' },
        { id: 'b', title: 'Beta' },
      ],
    }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks', key: 'id' } },
      { id: 'row', component: 'Input', label: { '@path': 'title' }, value: { '@path': 'draft' } },
    ),
  )
  const before = tree(reader)
  assert.deepEqual(
    before.children.map((child) => (child as ComponentNode).key),
    ['a', 'b'],
  )
  const beta = callback(find(before, 'Input', 'b'), 'onChange')
  reader.apply([
    data('/tasks', [
      { id: 'c', title: 'Gamma' },
      { id: 'b', title: 'Beta' },
      { id: 'a', title: 'Alpha' },
    ]),
  ])
  const after = tree(reader)
  assert.deepEqual(
    after.children.map((child) => (child as ComponentNode).key),
    ['c', 'b', 'a'],
  )
  assert.equal(callback(find(after, 'Input', 'b'), 'onChange'), beta, "Beta's control is the same one after it moved")
  // An edit through Beta's callback lands on Beta, wherever it is now.
  reader.dispatch(beta, ['typed into Beta'], { edit: 1 })
  assert.equal(reader.read('/tasks/1/draft'), 'typed into Beta')
  assert.equal(reader.read('/tasks/0/draft'), undefined)
  assert.equal(find(tree(reader), 'Input', 'b')!.props.value, 'typed into Beta')
})

test('an item with no key, or a key that repeats, is left out with a warning', () => {
  const { reader } = open(
    create({ tasks: [{ id: 'a' }, { title: 'no id' }, { id: 'a' }] }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks', key: 'id' } },
      { id: 'row', component: 'Text', text: { '@path': 'id' } },
    ),
  )
  const view = reader.view()
  assert.ok(view.ok)
  assert.equal((view.tree as ComponentNode).children.length, 1)
  assert.match(view.warnings.join('\n'), /has no id/)
  assert.match(view.warnings.join('\n'), /share the key "a"/)
})

test('a template without a key is refused, since the catalogue requires one', () => {
  const { reader } = open(create({ tasks: [] }))
  const result = reader.apply(
    components({ id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks' } }),
  )
  assert.deepEqual(result, {
    ok: false,
    error:
      'The template of component "root" names no key: a template names the path, relative to each item, whose value identifies the item.',
  })
  const extra = reader.apply(
    components({
      id: 'root',
      component: 'Stack',
      children: { componentId: 'row', path: '/tasks', key: 'id', sort: 'title' },
    }),
  )
  assert.equal(extra.ok, false)
})

test('a partial data update changes one path, and null removes a key', () => {
  const { reader } = open(
    create({ task: { title: 'Alpha', note: 'keep' }, owner: 'Ada' }),
    components(
      { id: 'root', component: 'Stack', children: ['title', 'owner'] },
      { id: 'title', component: 'Text', text: { '@path': '/task/title' } },
      { id: 'owner', component: 'Text', text: { '@path': '/owner' } },
    ),
  )
  let changes = 0
  reader.subscribe(() => (changes += 1))
  assert.ok(reader.apply(data('/task/title', 'Renamed')).ok)
  assert.deepEqual(reader.read('/task'), { title: 'Renamed', note: 'keep' })
  assert.deepEqual(texts(tree(reader)), ['Renamed', 'Ada'])
  assert.ok(reader.apply(data('/owner', null)).ok)
  assert.equal(reader.read('/owner'), undefined)
  assert.ok(!Object.hasOwn(reader.read('/') as object, 'owner'), 'the key is gone, not set to null')
  assert.deepEqual(texts(tree(reader)), ['Renamed'])
  assert.equal(changes, 2)
})

test('a two-way write updates the local data at once, sends nothing, and acknowledges the edit', () => {
  const { reader, sent } = open(
    create({ form: { title: '' } }),
    components({ id: 'root', component: 'Input', label: 'Title', value: { '@path': '/form/title' } }),
  )
  const input = tree(reader)
  assert.equal(input.props.value, '')
  assert.equal(input.props.$edit, 0)
  reader.dispatch(callback(input, 'onChange'), ['Ship it'], { edit: 4 })
  assert.equal(reader.read('/form/title'), 'Ship it')
  assert.deepEqual(sent, [], 'an edit is local')
  const after = tree(reader)
  assert.equal(after.props.value, 'Ship it')
  assert.equal(after.props.$edit, 4, 'the edit is applied, so the window takes the value as the reader’s word')
})

test('an edit with an action of its own writes first, and the event carries the new value', () => {
  const { reader, sent } = open(
    create({ filter: 'all' }),
    components({
      id: 'root',
      component: 'Select',
      label: 'Show',
      options: [
        { value: 'all', label: 'All' },
        { value: 'mine', label: 'Mine' },
      ],
      value: { '@path': '/filter' },
      onChange: { event: { name: 'filter.changed', context: { filter: { '@path': '/filter' } } } },
    }),
  )
  reader.dispatch(callback(tree(reader), 'onChange'), ['mine'], { edit: 1 })
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0]!.action.context, { filter: 'mine', $event: 'mine' })
})

test('a press on an event sends one action, with its context resolved against the item it was pressed in', () => {
  const { reader, sent } = open(
    create({
      tasks: [
        { id: 't1', title: 'One' },
        { id: 't2', title: 'Two' },
      ],
      user: 'ada',
    }),
    components(
      { id: 'root', component: 'List', children: { componentId: 'item', path: '/tasks', key: 'id' } },
      {
        id: 'item',
        component: 'ListItem',
        title: { '@path': 'title' },
        onPress: {
          event: { name: 'task.open', context: { id: { '@path': 'id' }, by: { '@path': '/user' }, from: 'list' } },
        },
      },
    ),
  )
  reader.dispatch(callback(find(tree(reader), 'ListItem', 't2'), 'onPress'), [])
  assert.deepEqual(sent, [
    {
      version: '1.0',
      action: {
        name: 'task.open',
        surfaceId: 'board',
        sourceComponentId: 'item',
        timestamp: '2026-12-07T00:00:00.000Z',
        context: { id: 't2', by: 'ada', from: 'list' },
      },
    },
  ])
})

test('a component held by a template item presses for its own item, not for the last one built', () => {
  const { reader, sent } = open(
    create({
      tasks: [
        { id: 't1', title: 'One' },
        { id: 't2', title: 'Two' },
      ],
    }),
    components(
      { id: 'root', component: 'List', children: { componentId: 'item', path: '/tasks', key: 'id' } },
      { id: 'item', component: 'ListItem', title: { '@path': 'title' }, children: ['menu'] },
      { id: 'menu', component: 'Menu', label: 'Actions', children: ['remove'] },
      {
        id: 'remove',
        component: 'MenuItem',
        label: 'Remove',
        onSelect: { event: { name: 'task.remove', context: { id: { '@path': 'id' } } } },
      },
    ),
  )
  const first = find(find(tree(reader), 'ListItem', 't1')!, 'MenuItem')
  reader.dispatch(callback(first, 'onSelect'), [])
  assert.deepEqual(
    sent.map((message) => message.action.context),
    [{ id: 't1' }],
  )
})

test('set and toggle change only the local data, from the root and relative to an item', () => {
  const { reader, sent } = open(
    create({ view: { drawer: false }, tasks: [{ id: 'a', done: false }] }),
    components(
      { id: 'root', component: 'Stack', children: ['open', 'list'] },
      {
        id: 'open',
        component: 'Button',
        text: 'Details',
        onPress: { functionCall: { '@call': 'set', args: { path: '/view/drawer', value: true } } },
      },
      { id: 'list', component: 'List', children: { componentId: 'item', path: '/tasks', key: 'id' } },
      {
        id: 'item',
        component: 'ListItem',
        title: 'Task',
        current: { '@path': 'done' },
        onPress: { functionCall: { '@call': 'toggle', args: { path: 'done' } } },
      },
    ),
  )
  reader.dispatch(callback(find(tree(reader), 'Button'), 'onPress'), [])
  assert.equal(reader.read('/view/drawer'), true)
  reader.dispatch(callback(find(tree(reader), 'ListItem', 'a'), 'onPress'), [])
  assert.equal(reader.read('/tasks/0/done'), true)
  assert.equal(find(tree(reader), 'ListItem', 'a')!.props.current, true)
  reader.dispatch(callback(find(tree(reader), 'ListItem', 'a'), 'onPress'), [])
  assert.equal(reader.read('/tasks/0/done'), false)
  assert.deepEqual(sent, [], 'a client function sends nothing')
})

test('clear removes a value, and visible shows and hides a component and what it holds', () => {
  const { reader } = open(
    create({ view: { details: true }, draft: 'x' }),
    components(
      { id: 'root', component: 'Stack', children: ['toggle', 'details', 'reset'] },
      {
        id: 'toggle',
        component: 'Button',
        text: 'Details',
        onPress: { functionCall: { '@call': 'toggle', args: { path: '/view/details' } } },
      },
      { id: 'details', component: 'Card', title: 'Details', visible: { '@path': '/view/details' }, children: ['body'] },
      { id: 'body', component: 'Text', text: 'Inside' },
      {
        id: 'reset',
        component: 'Button',
        text: 'Reset',
        visible: { '@call': 'required', args: { value: { '@path': '/draft' } } },
        onPress: { functionCall: { '@call': 'clear', args: { path: '/draft' } } },
      },
    ),
  )
  assert.ok(find(tree(reader), 'Card'))
  reader.dispatch(callback(find(tree(reader), 'Button', 'toggle'), 'onPress'), [])
  assert.equal(find(tree(reader), 'Card'), undefined)
  assert.ok(!texts(tree(reader)).includes('Inside'))
  reader.dispatch(callback(find(tree(reader), 'Button', 'reset'), 'onPress'), [])
  assert.equal(reader.read('/draft'), undefined)
  assert.equal(find(tree(reader), 'Button', 'reset'), undefined, 'a check can drive visible too')
})

test('a failing check disables a button and says why; it passes once the data does', () => {
  const { reader, sent } = open(
    create({ email: '' }),
    components(
      { id: 'root', component: 'Stack', children: ['email', 'send'] },
      {
        id: 'email',
        component: 'Input',
        label: 'Email',
        value: { '@path': '/email' },
        '@checks': [{ condition: { '@call': 'email', args: { value: { '@path': '/email' } } }, message: 'An email' }],
      },
      {
        id: 'send',
        component: 'Button',
        text: 'Send',
        '@checks': [
          {
            condition: {
              '@call': 'and',
              args: { values: [{ '@call': 'required', args: { value: { '@path': '/email' } } }] },
            },
            message: 'Fill in the email first',
          },
        ],
        onPress: { event: { name: 'send', context: { email: { '@path': '/email' } } } },
      },
    ),
  )
  let button = find(tree(reader), 'Button')!
  assert.equal(button.props.disabled, true)
  assert.equal(button.props.tooltip, 'Fill in the email first')
  assert.equal(find(tree(reader), 'Input')!.props.invalid, true)
  reader.dispatch(callback(find(tree(reader), 'Input'), 'onChange'), ['dev@example.com'], { edit: 1 })
  button = find(tree(reader), 'Button')!
  assert.equal(button.props.disabled, undefined)
  assert.equal(find(tree(reader), 'Input')!.props.invalid, undefined)
  reader.dispatch(callback(button, 'onPress'), [])
  assert.deepEqual(sent[0]!.action.context, { email: 'dev@example.com' })
})

test('only protocol 1.0 and a catalogue this client knows are read; anything else is refused with a sentence', () => {
  const reader = createSurfaceReader({ send: () => {} })
  const older = reader.apply({ version: 'v0.9', createSurface: { surfaceId: 's', catalogId: CATALOG } })
  assert.deepEqual(older, {
    ok: false,
    error: 'This surface message has version "v0.9", and BuildDog reads A2UI version 1.0 only.',
  })
  for (const catalogId of ['builddog/catalog/11', 'builddog/catalog/08', 'builddog/catalog/09', 'another/catalog/8']) {
    const other = reader.apply({ version: '1.0', createSurface: { surfaceId: 's', catalogId } })
    assert.deepEqual(other, {
      ok: false,
      error: `This surface is written for "${catalogId}", and BuildDog draws the catalogue builddog/catalog/10 only.`,
    })
  }
  assert.equal(reader.surfaceId, null)
  assert.deepEqual(reader.view(), { ok: true, tree: null, nodes: 0, warnings: [] })
})

test('a surface written for an older catalogue is drawn, since each catalogue only adds to the one before', () => {
  // A desktop that is not yet updated sends catalogue 7 to a client that knows 8.
  const written = create({ label: 'Ship it' })
  written.createSurface.catalogId = 'builddog/catalog/7'
  const { reader, sent } = open(
    written,
    components({ id: 'root', component: 'Button', text: { '@path': '/label' }, onPress: { event: { name: 'ship' } } }),
  )
  assert.equal(reader.surfaceId, 'board')
  const button = find(tree(reader), 'Button')!
  assert.deepEqual(texts(button), ['Ship it'])
  reader.dispatch(callback(button, 'onPress'), [])
  assert.equal(sent[0]!.action.name, 'ship')
})

test('a message the catalogue refuses leaves the surface as it was', () => {
  const { reader } = open(create({}), components({ id: 'root', component: 'Text', text: 'Before' }))
  const refused = reader.apply(components({ id: 'root', component: 'Text', text: 'After', colour: 'red' }))
  assert.equal(refused.ok, false)
  assert.deepEqual(texts(tree(reader)), ['Before'])
  const tone = reader.apply(components({ id: 'root', component: 'Text', text: 'After', tone: 'purple' }))
  assert.equal(tone.ok, false)
  assert.equal(reader.apply(components({ id: 'root', component: 'Carousel' })).ok, false)
  assert.equal(reader.apply(data('/x', 1) as never).ok, true)
  const elsewhere = reader.apply({ version: '1.0', updateDataModel: { surfaceId: 'other', path: '/x', value: 1 } })
  assert.deepEqual(elsewhere, {
    ok: false,
    error: 'There is no surface "other" to apply a updateDataModel message to.',
  })
})

test('a message over the size limit is refused before it is validated', () => {
  const { reader } = open(create({}))
  const big = 'x'.repeat(600 * 1024)
  const result = reader.apply(data('/note', big))
  assert.equal(result.ok, false)
  assert.ok(!result.ok && /larger than BuildDog reads/.test(result.error))
  assert.equal(reader.read('/note'), undefined)
})

test('a surface that loops back on itself is refused, and so is one deeper than 50', () => {
  const { reader } = open(create({}))
  const loop = reader.apply(
    components(
      { id: 'root', component: 'Stack', children: ['a'] },
      { id: 'a', component: 'Stack', children: ['root'] },
    ),
  )
  assert.equal(loop.ok, false)
  const chain = (length: number) =>
    Array.from({ length }, (_, index) => ({
      id: index === 0 ? 'root' : `n${index}`,
      component: 'Stack',
      children: index === length - 1 ? [] : [`n${index + 1}`],
    }))
  // The A2UI reader's own limit, under the tree's 64.
  const deep = reader.apply(components(...chain(55)))
  assert.ok(!deep.ok && /depth > 50/.test(deep.error))
  assert.ok(reader.apply(components(...chain(40))).ok)
  assert.ok(reader.view().ok)
})

test('deleting the surface draws nothing, and a press on a stale callback does nothing', () => {
  const { reader, sent } = open(
    create({}),
    components({ id: 'root', component: 'Button', text: 'Go', onPress: { event: { name: 'go' } } }),
  )
  const stale = callback(tree(reader), 'onPress')
  assert.ok(reader.apply({ version: '1.0', deleteSurface: { surfaceId: 'board' } }).ok)
  assert.equal(reader.surfaceId, null)
  assert.deepEqual(reader.view(), { ok: true, tree: null, nodes: 0, warnings: [] })
  reader.dispatch(stale, [])
  assert.deepEqual(sent, [])
})

test('an AgentPicker writes the three values of a choice to their bindings', () => {
  const { reader } = open(
    create({ agent: { cli: 'claude-code' } }),
    components({
      id: 'root',
      component: 'AgentPicker',
      label: 'Agent',
      cli: { '@path': '/agent/cli' },
      model: { '@path': '/agent/model' },
      effort: { '@path': '/agent/effort' },
    }),
  )
  reader.dispatch(callback(tree(reader), 'onChange'), [{ cli: 'codex', model: 'gpt-6' }], { edit: 1 })
  assert.deepEqual(reader.read('/agent'), { cli: 'codex', model: 'gpt-6' })
})

test('the format functions write numbers, amounts, dates and plurals in the viewer’s language', () => {
  const reader = createSurfaceReader({ send: () => {}, locale: 'en-US', timeZone: 'UTC' })
  const applied = reader.apply([
    create({ n: 1234.5, at: Date.UTC(2026, 11, 7, 15, 4), count: 1 }),
    components(
      { id: 'root', component: 'Stack', children: ['n', 'money', 'date', 'plural'] },
      {
        id: 'n',
        component: 'Text',
        text: { '@call': 'formatNumber', args: { value: { '@path': '/n' }, decimals: 1 } },
      },
      {
        id: 'money',
        component: 'Text',
        text: { '@call': 'formatCurrency', args: { value: { '@path': '/n' }, currency: 'EUR' } },
      },
      {
        id: 'date',
        component: 'Text',
        text: { '@call': 'formatDate', args: { value: { '@path': '/at' }, format: "EEEE, MMM d 'at' h:mm a" } },
      },
      {
        id: 'plural',
        component: 'Text',
        text: { '@call': 'pluralize', args: { value: { '@path': '/count' }, one: 'one task', other: 'tasks' } },
      },
    ),
  ])
  assert.ok(applied.ok)
  assert.deepEqual(texts(tree(reader)), ['1,234.5', '€1,234.50', 'Monday, Dec 7 at 3:04 PM', 'one task'])
})

test('the controls inside each item of a template are its own: a press and a keystroke land on their item', () => {
  const { reader, sent } = open(
    create({
      tasks: [
        { id: 'a', title: 'Alpha' },
        { id: 'b', title: 'Beta' },
      ],
    }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks', key: 'id' } },
      { id: 'row', component: 'Row', children: ['remove', 'draft'] },
      {
        id: 'remove',
        component: 'Button',
        text: 'Delete',
        onPress: { event: { name: 'task.delete', context: { id: { '@path': 'id' } } } },
      },
      { id: 'draft', component: 'Input', label: 'Draft', value: { '@path': 'draft' } },
    ),
  )
  const rows = tree(reader).children as ComponentNode[]
  const [first, second] = rows
  assert.notEqual(callback(find(first!, 'Button'), 'onPress'), callback(find(second!, 'Button'), 'onPress'))
  reader.dispatch(callback(find(first!, 'Button'), 'onPress'), [])
  reader.dispatch(callback(find(second!, 'Button'), 'onPress'), [])
  assert.deepEqual(
    sent.map((message) => message.action.context),
    [{ id: 'a' }, { id: 'b' }],
  )
  reader.dispatch(callback(find(first!, 'Input'), 'onChange'), ['for alpha'], { edit: 1 })
  reader.dispatch(callback(find(second!, 'Input'), 'onChange'), ['for beta'], { edit: 1 })
  assert.equal(reader.read('/tasks/0/draft'), 'for alpha')
  assert.equal(reader.read('/tasks/1/draft'), 'for beta')
})

test('a lane and a card name what they stand for as laneId and cardId, which may be bound', () => {
  const { reader, sent } = open(
    create({
      lanes: [
        { id: 'todo', title: 'To do', cards: [{ id: 'c1', title: 'Write' }] },
        { id: 'done', title: 'Done', cards: [] },
      ],
    }),
    components(
      {
        id: 'root',
        component: 'Board',
        label: 'Tasks',
        onMove: { event: { name: 'card.move' } },
        children: { componentId: 'lane', path: '/lanes', key: 'id' },
      },
      {
        id: 'lane',
        component: 'Lane',
        laneId: { '@path': 'id' },
        title: { '@path': 'title' },
        children: { componentId: 'card', path: 'cards', key: 'id' },
      },
      { id: 'card', component: 'BoardCard', cardId: { '@path': 'id' }, title: { '@path': 'title' } },
    ),
  )
  const board = tree(reader)
  assert.deepEqual(
    board.children.map((lane) => [(lane as ComponentNode).type, (lane as ComponentNode).props.id]),
    [
      ['Lane', 'todo'],
      ['Lane', 'done'],
    ],
  )
  assert.equal(find(board, 'BoardCard')!.props.id, 'c1')
  reader.dispatch(callback(board, 'onMove'), [{ card: 'c1', lane: 'done', index: 0 }], { edit: 1 })
  assert.deepEqual(sent[0]!.action.context, { $event: { card: 'c1', lane: 'done', index: 0 } })
})

test('a surface created again replaces the one held only once the replacement is accepted', () => {
  const { reader } = open(
    create({ form: { title: '' } }),
    components({ id: 'root', component: 'Input', label: 'Title', value: { '@path': '/form/title' } }),
  )
  reader.dispatch(callback(tree(reader), 'onChange'), ['typed'], { edit: 1 })
  const refused = reader.apply(create({}, [{ id: 'root', component: 'Carousel' }]))
  assert.equal(refused.ok, false)
  assert.equal(reader.surfaceId, 'board')
  assert.equal(reader.read('/form/title'), 'typed', 'the local write is kept')
  assert.equal(tree(reader).props.value, 'typed')
  assert.ok(reader.apply(create({ fresh: true }, [{ id: 'root', component: 'Text', text: 'Again' }])).ok)
  assert.deepEqual(texts(tree(reader)), ['Again'])
  assert.equal(reader.read('/form'), undefined)
})

test('a surface created with more components than the limit is refused', () => {
  const reader = createSurfaceReader({ send: () => {} })
  const many = Array.from({ length: 5001 }, (_, index) => ({
    id: index === 0 ? 'root' : `t${index}`,
    component: 'Text',
    text: 'x',
  }))
  const result = reader.apply(create({}, many))
  assert.deepEqual(result, { ok: false, error: 'A surface holds at most 5000 components.' })
  assert.equal(reader.surfaceId, null)
})

test('a prop that may be null can be bound, given as null, or given as itself', () => {
  const at = Date.UTC(2026, 11, 7, 9)
  const { reader } = open(
    create({ view: { draft: { due: at } } }),
    components(
      { id: 'root', component: 'Stack', children: ['due', 'start', 'none'] },
      { id: 'due', component: 'DateTimeInput', label: 'Due', value: { '@path': '/view/draft/due' } },
      {
        id: 'start',
        component: 'DateTimeInput',
        label: 'Start',
        value: { '@call': 'formatString', args: { value: '2026-12-07T09:00:00Z' } },
      },
      { id: 'none', component: 'DateTimeInput', label: 'None', value: null },
    ),
  )
  const drawn = tree(reader)
  assert.equal(find(drawn, 'DateTimeInput', 'due')!.props.value, at)
  assert.equal(find(drawn, 'DateTimeInput', 'none')!.props.value, null)
  const refused = reader.apply(components({ id: 'none', component: 'DateTimeInput', label: 'None', value: true }))
  assert.equal(refused.ok, false, 'a value that is neither a moment nor null is still refused')
})

test('a component whose id or type is not a text is refused with a sentence, and nothing throws', () => {
  const { reader } = open(create({}), components({ id: 'root', component: 'Text', text: 'Kept' }))
  for (const component of [
    { id: { toString: 0 }, component: 'Stack', children: { componentId: 'row', path: '/x' } },
    { id: 'row', component: { toString: 0 } },
    'root',
    null,
  ]) {
    let result: ReturnType<SurfaceReader['apply']> | undefined
    assert.doesNotThrow(() => (result = reader.apply(components(component))))
    assert.equal(result!.ok, false)
    assert.match(result!.ok ? '' : result!.error, /^A component is an object with a text id and a text component/)
  }
  assert.deepEqual(texts(tree(reader)), ['Kept'])
})

test('the size gate stops at the first excess, without reading the rest of a long list', () => {
  const { reader } = open(create({}))
  let reads = 0
  const nulls = new Proxy(new Array<null>(3_000_000).fill(null), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/u.test(key)) reads += 1
      return Reflect.get(target, key, receiver) as unknown
    },
  })
  const result = reader.apply(data('/many', nulls))
  assert.ok(!result.ok && /larger than BuildDog reads/u.test(result.error))
  assert.ok(reads < 100_000, `read ${reads} items of the list`)
})

test('a function that changes something is refused anywhere but an action', () => {
  const { reader } = open(create({ view: { on: false } }), components({ id: 'root', component: 'Text', text: 'Kept' }))
  const opening = reader.apply(
    components({ id: 'root', component: 'Text', text: { '@call': 'openUrl', args: { url: 'https://example.com' } } }),
  )
  assert.deepEqual(opening, {
    ok: false,
    error:
      'The text of component "root" calls openUrl, which changes something, so it may run only from an action such as a press.',
  })
  const toggling = reader.apply(
    components({
      id: 'root',
      component: 'Button',
      text: 'Go',
      visible: { '@call': 'not', args: { value: { '@call': 'toggle', args: { path: '/view/on' } } } },
    }),
  )
  assert.ok(!toggling.ok && /calls toggle/u.test(toggling.error))
  const checking = reader.apply(
    components({
      id: 'root',
      component: 'Button',
      text: 'Go',
      '@checks': [{ condition: { '@call': 'set', args: { path: '/view/on', value: true } }, message: 'no' }],
    }),
  )
  assert.ok(!checking.ok && /calls set/u.test(checking.error))
  assert.deepEqual(texts(tree(reader)), ['Kept'])
})

test('drawing never opens a link and never changes the data', () => {
  const opened: string[] = []
  const reader = createSurfaceReader({ send: () => {}, openUrl: (url) => opened.push(url), locale: 'en-US' })
  const applied = reader.apply([
    create({ name: 'Ada', n: 3, flag: true, items: [{ id: 'a' }] }),
    components(
      { id: 'root', component: 'Stack', children: ['a', 'b', 'list'] },
      {
        id: 'a',
        component: 'Text',
        visible: {
          '@call': 'and',
          args: { values: [{ '@path': '/flag' }, { '@call': 'not', args: { value: false } }] },
        },
        text: { '@call': 'formatString', args: { value: 'Hello ${/name}' } },
      },
      {
        id: 'b',
        component: 'Button',
        text: { '@call': 'pluralize', args: { value: { '@path': '/n' }, one: 'one', other: 'many' } },
        '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Name' }],
        onPress: { functionCall: { '@call': 'openUrl', args: { url: 'https://example.com' } } },
      },
      { id: 'list', component: 'List', children: { componentId: 'item', path: '/items', key: 'id' } },
      {
        id: 'item',
        component: 'ListItem',
        title: { '@call': 'formatNumber', args: { value: { '@path': '/n' } } },
        onPress: { functionCall: { '@call': 'toggle', args: { path: '/flag' } } },
      },
    ),
  ])
  assert.ok(applied.ok, applied.ok ? '' : applied.error)
  const before = structuredClone(reader.read('/'))
  for (let round = 0; round < 3; round += 1) {
    reader.apply(data('/n', 3 + round))
    assert.ok(reader.view().ok)
  }
  assert.deepEqual(opened, [])
  assert.deepEqual(reader.read('/'), { ...(before as object), n: 5 })
})

test('a function that needs a press runs only from a press on a pressable control that the window granted', () => {
  const opened: string[] = []
  const reader = createSurfaceReader({ send: () => {}, openUrl: (url) => opened.push(url) })
  const open = { functionCall: { '@call': 'openUrl', args: { url: 'https://example.com' } } }
  assert.ok(
    reader.apply([
      create({ draft: '' }),
      components(
        { id: 'root', component: 'Stack', children: ['go', 'field', 'menu'] },
        { id: 'go', component: 'Button', text: 'Open', onPress: open },
        { id: 'field', component: 'Input', label: 'Draft', value: { '@path': '/draft' }, onChange: open },
        { id: 'menu', component: 'Menu', label: 'More', children: ['trigger', 'item'] },
        { id: 'trigger', component: 'Button', text: 'More' },
        { id: 'item', component: 'MenuItem', label: 'Open', onSelect: open },
      ),
    ]).ok,
  )
  const drawn = tree(reader)
  reader.dispatch(callback(find(drawn, 'Button', 'go'), 'onPress'), [])
  assert.deepEqual(opened, [], 'a press without the window’s grant opens nothing')
  reader.dispatch(callback(find(drawn, 'Input'), 'onChange'), ['x'], { edit: 1, gesture: true })
  assert.deepEqual(opened, [], 'an edit is not a press, whatever it claims')
  assert.equal(reader.read('/draft'), 'x', 'the edit itself is written')
  reader.dispatch(callback(find(tree(reader), 'Button', 'go'), 'onPress'), [], { gesture: true })
  reader.dispatch(callback(find(tree(reader), 'MenuItem'), 'onSelect'), [], { gesture: true })
  assert.deepEqual(opened, ['https://example.com', 'https://example.com'])
})

test('a path through __proto__, constructor or prototype is refused when the message is applied', () => {
  const { reader } = open(create({ a: { b: 1 } }), components({ id: 'root', component: 'Text', text: 'Kept' }))
  for (const component of [
    { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/__proto__', key: 'id' } },
    { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/a', key: 'constructor/name' } },
    { id: 'root', component: 'Text', text: { '@path': '/a/constructor' } },
    {
      id: 'root',
      component: 'Button',
      text: 'Go',
      onPress: { functionCall: { '@call': 'set', args: { path: 'prototype/x', value: 1 } } },
    },
  ]) {
    const result = reader.apply(components(component))
    assert.ok(!result.ok && /__proto__, constructor or prototype/u.test(result.error), JSON.stringify(component))
  }
  assert.doesNotThrow(() => reader.view())
  assert.deepEqual(texts(tree(reader)), ['Kept'])
})

test('an edit that cannot be written, or an action that resolves to nothing, warns and never throws', () => {
  const { reader, sent } = open(
    create({ n: 5 }),
    components(
      { id: 'root', component: 'Stack', children: ['deep', 'go'] },
      { id: 'deep', component: 'Input', label: 'Deep', value: { '@path': '/n/deep' } },
      { id: 'go', component: 'Button', text: 'Go', onPress: { event: { name: 'go', userMessage: { '@path': '/n' } } } },
    ),
  )
  assert.doesNotThrow(() => reader.dispatch(callback(find(tree(reader), 'Input'), 'onChange'), ['x'], { edit: 3 }))
  assert.equal(find(tree(reader), 'Input')!.props.$edit, 3, 'the edit is answered all the same')
  assert.doesNotThrow(() => reader.dispatch(callback(find(tree(reader), 'Button'), 'onPress'), []))
  assert.deepEqual(sent, [])
  const view = reader.view()
  assert.ok(view.ok)
  assert.match(view.warnings.join('\n'), /could not be written to \/n\/deep/u)
  assert.match(view.warnings.join('\n'), /The action of Button go could not be resolved/u)
})

test('a keystroke that arrives after a reorder, before the next draw, lands on its own item', () => {
  const { reader } = open(
    create({ tasks: [{ id: 'a' }, { id: 'b' }] }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks', key: 'id' } },
      { id: 'row', component: 'Input', label: 'Draft', value: { '@path': 'draft' } },
    ),
  )
  const beta = callback(find(tree(reader), 'Input', 'b'), 'onChange')
  assert.ok(reader.apply(data('/tasks', [{ id: 'b' }, { id: 'a' }])).ok)
  reader.dispatch(beta, ['for beta'], { edit: 1 })
  assert.deepEqual(reader.read('/tasks'), [{ id: 'b', draft: 'for beta' }, { id: 'a' }])
})

test('an AgentPicker writes only its choice, and leaves its other bound props alone', () => {
  const { reader } = open(
    create({ agent: { cli: 'claude-code' }, locked: false, name: 'Agent' }),
    components({
      id: 'root',
      component: 'AgentPicker',
      label: { '@path': '/name' },
      disabled: { '@path': '/locked' },
      cli: { '@path': '/agent/cli' },
      model: { '@path': '/agent/model' },
    }),
  )
  reader.dispatch(callback(tree(reader), 'onChange'), [{ cli: 'codex', model: 'gpt-6' }], { edit: 1 })
  assert.deepEqual(reader.read('/'), { agent: { cli: 'codex', model: 'gpt-6' }, locked: false, name: 'Agent' })
})

/** Times a view, which must be refused for its work, or drawn, quickly either way. */
function timedView(reader: SurfaceReader): { view: ReturnType<SurfaceReader['view']>; ms: number } {
  const start = performance.now()
  const view = reader.view()
  return { view, ms: performance.now() - start }
}

test('a view that needs more work than the budget is refused: many references to one long template', () => {
  const lanes = Array.from({ length: 1000 }, (_, index) => `l${index}`)
  const { reader } = open(
    create({ items: new Array(10_000).fill(null) }),
    components(
      { id: 'root', component: 'Stack', children: lanes },
      ...lanes.map((id) => ({
        id,
        component: 'Stack',
        children: { componentId: 'row', path: '/items', key: 'id' },
      })),
      { id: 'row', component: 'Text', text: 'x' },
    ),
  )
  const { view, ms } = timedView(reader)
  assert.ok(!view.ok && /more work to draw than BuildDog allows/u.test(view.error), JSON.stringify(view).slice(0, 200))
  // Generous, so that a loaded machine passes: without the budget, these run for minutes or run out of memory.
  assert.ok(ms < 10_000, `took ${Math.round(ms)} ms`)
})

test('a view that needs more work than the budget is refused: a long call in every item', () => {
  const { reader } = open(
    create({ items: Array.from({ length: 4900 }, (_, index) => ({ id: `i${index}` })) }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/items', key: 'id' } },
      {
        id: 'row',
        component: 'Text',
        text: 'x',
        // `and` takes at most 64 values, so the long call nests: 64 of 64 bindings each.
        visible: {
          '@call': 'and',
          args: {
            values: new Array(64).fill({ '@call': 'and', args: { values: new Array(64).fill({ '@path': 'id' }) } }),
          },
        },
      },
    ),
  )
  const { view, ms } = timedView(reader)
  assert.ok(!view.ok && /more work to draw than BuildDog allows/u.test(view.error))
  // Generous, so that a loaded machine passes: without the budget, these run for minutes or run out of memory.
  assert.ok(ms < 10_000, `took ${Math.round(ms)} ms`)
})

test('equals and includes compare an item with what the viewer picked, and not turns one round', () => {
  const { reader } = open(
    create({
      items: [
        { id: 'a', tags: ['x'] },
        { id: 'b', tags: ['y', 'x'] },
        { id: 'c', tags: [] },
      ],
      view: { selected: 'b', picked: ['a', 'c'], filter: { tag: 'x' } },
    }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/items', key: 'id' } },
      { id: 'row', component: 'Stack', children: ['selected', 'picked', 'unpicked', 'tagged'] },
      {
        id: 'selected',
        component: 'Text',
        text: 'selected',
        visible: { '@call': 'equals', args: { a: { '@path': 'id' }, b: { '@path': '/view/selected' } } },
      },
      {
        id: 'picked',
        component: 'Text',
        text: 'picked',
        visible: { '@call': 'includes', args: { list: { '@path': '/view/picked' }, value: { '@path': 'id' } } },
      },
      {
        id: 'unpicked',
        component: 'Text',
        text: 'unpicked',
        visible: {
          '@call': 'not',
          args: {
            value: { '@call': 'includes', args: { list: { '@path': '/view/picked' }, value: { '@path': 'id' } } },
          },
        },
      },
      {
        id: 'tagged',
        component: 'Text',
        text: 'tagged',
        // Objects compare by what they hold, not by which object they are.
        visible: {
          '@call': 'equals',
          args: { a: { '@path': '/view/filter' }, b: { tag: 'x' } },
        },
      },
    ),
  )
  const rows = tree(reader).children as ComponentNode[]
  assert.deepEqual(rows.map(texts), [
    ['picked', 'tagged'],
    ['selected', 'unpicked', 'tagged'],
    ['picked', 'tagged'],
  ])
  reader.apply(data('/view/selected', 'c'))
  assert.deepEqual(texts((tree(reader).children as ComponentNode[])[2]!), ['selected', 'picked', 'tagged'])
})

test('a view that needs more work than the budget is refused: equals on a large value in every item', () => {
  // Objects, which a call is not charged for by their size, so that only the comparison's own walk is charged.
  const big = Object.fromEntries(Array.from({ length: 2000 }, (_, index) => [`k${index}`, { n: index }]))
  const { reader } = open(
    create({
      big,
      same: structuredClone(big),
      items: Array.from({ length: 2000 }, (_, index) => ({ id: `i${index}` })),
    }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/items', key: 'id' } },
      {
        id: 'row',
        component: 'Text',
        text: 'x',
        visible: { '@call': 'equals', args: { a: { '@path': '/big' }, b: { '@path': '/same' } } },
      },
    ),
  )
  const { view, ms } = timedView(reader)
  assert.ok(!view.ok && /more work to draw than BuildDog allows/u.test(view.error), JSON.stringify(view).slice(0, 200))
  // Generous, so that a loaded machine passes.
  assert.ok(ms < 10_000, `took ${Math.round(ms)} ms`)
})

test('formatString puts in text and numbers, not whole structures, so ${/} in every item stays cheap', () => {
  const { reader } = open(
    create({
      blob: 'x'.repeat(300_000),
      items: Array.from({ length: 2400 }, (_, index) => ({ id: `i${index}` })),
    }),
    components(
      { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/items', key: 'id' } },
      { id: 'row', component: 'Text', text: { '@call': 'formatString', args: { value: '${/} ${id}' } } },
    ),
  )
  const { view, ms } = timedView(reader)
  // Generous, so that a loaded machine passes: without the budget, these run for minutes or run out of memory.
  assert.ok(ms < 10_000, `took ${Math.round(ms)} ms`)
  assert.ok(view.ok && view.tree !== null, JSON.stringify(view).slice(0, 300))
  assert.deepEqual(texts((view.tree as ComponentNode).children[0] as ComponentNode), [' i0'])
})

test('formatDate reuses its formatters, and a pattern longer than the cap formats nothing', () => {
  const Original = Intl.DateTimeFormat
  let made = 0
  const counting = function (this: unknown, ...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
    made += 1
    return new Original(...args)
  } as unknown as typeof Intl.DateTimeFormat
  Object.assign(counting, Original)
  Intl.DateTimeFormat = counting
  try {
    const reader = createSurfaceReader({ send: () => {}, locale: 'en-US', timeZone: 'UTC' })
    const at = Date.UTC(2026, 11, 7, 15, 4)
    assert.ok(
      reader.apply([
        create({
          long: 'd'.repeat(65),
          items: Array.from({ length: 50 }, (_, index) => ({ id: `i${index}`, at })),
        }),
        components(
          { id: 'root', component: 'Stack', children: ['long', 'list'] },
          {
            id: 'long',
            component: 'Text',
            text: { '@call': 'formatDate', args: { value: at, format: { '@path': '/long' } } },
          },
          { id: 'list', component: 'Stack', children: { componentId: 'row', path: '/items', key: 'id' } },
          {
            id: 'row',
            component: 'Text',
            text: { '@call': 'formatDate', args: { value: { '@path': 'at' }, format: 'yyyy-MM-dd HH:mm d d d' } },
          },
        ),
      ]).ok,
    )
    const drawn = tree(reader)
    assert.deepEqual(texts(find(drawn, 'Text', 'long')!), [])
    assert.deepEqual(texts(find(drawn, 'Text', 'i0')!), ['2026-12-07 15:04 7 7 7'])
    assert.ok(made <= 6, `made ${made} formatters`)
  } finally {
    Intl.DateTimeFormat = Original
  }
})

test('and and or take at most 64 values, and a date pattern at most 64 characters', () => {
  const { reader } = open(create({}), components({ id: 'root', component: 'Text', text: 'Kept' }))
  const long = reader.apply(
    components({
      id: 'root',
      component: 'Text',
      text: 'x',
      visible: { '@call': 'or', args: { values: new Array(65).fill(true) } },
    }),
  )
  assert.ok(!long.ok && /at most 64/u.test(long.error))
  const pattern = reader.apply(
    components({
      id: 'root',
      component: 'Text',
      text: { '@call': 'formatDate', args: { value: 0, format: 'y'.repeat(65) } },
    }),
  )
  assert.ok(!pattern.ok && /at most 64/u.test(pattern.error))
})

test('a regex check takes only patterns whose matching cannot run away, and caps the text it tests', () => {
  const { reader } = open(create({ v: '' }), components({ id: 'root', component: 'Text', text: 'Kept' }))
  const check = (pattern: unknown) =>
    reader.apply(
      components({
        id: 'root',
        component: 'Input',
        label: 'Code',
        value: { '@path': '/v' },
        '@checks': [{ condition: { '@call': 'regex', args: { value: { '@path': '/v' }, pattern } }, message: 'No' }],
      }),
    )
  for (const pattern of [
    '(a|aa){1,30}b',
    '(a+)+b',
    '(?:x*y)*',
    '(a)\\1',
    '(?=a)a',
    '(?<!a)b',
    'a*a*a*b',
    'x'.repeat(257),
    // Alternation without any quantifier still backtracks exponentially: 42 of these in a row ran past a minute.
    '(a|aa)'.repeat(42),
    '((a|aa)(a|aa))'.repeat(20),
    '(?:a|aa)b',
    'ab|cd',
    '(?:ab)+',
  ]) {
    const result = check(pattern)
    assert.ok(!result.ok && /A regex check of component "root" is refused/u.test(result.error), pattern)
  }
  assert.equal(check({ '@path': '/p' }).ok, false, 'a pattern is written out')
  for (const pattern of ['[A-Z]{2}-\\d{4}', '\\S+@\\S+', '^[a-z]+$', '\\p{L}{1,32}', '.*done.*', '[(|)]+'])
    assert.ok(check(pattern).ok, pattern)
  assert.ok(check('[a-z]+').ok)
  assert.ok(reader.apply(data('/v', 'abc')).ok)
  assert.equal(find(tree(reader), 'Input')!.props.invalid, undefined)
  assert.ok(reader.apply(data('/v', 'a'.repeat(2001))).ok)
  assert.equal(find(tree(reader), 'Input')!.props.invalid, true, 'a text longer than 2,000 characters fails the check')
})

test('only the basic catalogue’s translator may key a template by position', () => {
  const { reader } = open(create({ tasks: [] }))
  const result = reader.apply(
    components({ id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks', key: '@index' } }),
  )
  assert.ok(!result.ok && /keys its items by position/u.test(result.error))
})

test('every path in a message is at most 1,024 characters and 32 segments', () => {
  const { reader } = open(
    create({ items: new Array(10_000).fill(null) }),
    components({ id: 'root', component: 'Text', text: 'Kept' }),
  )
  const long = '/a'.repeat(75_000)
  const deep = '/a'.repeat(33)
  for (const component of [
    { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/items', key: long } },
    { id: 'root', component: 'Stack', children: { componentId: 'row', path: deep, key: 'id' } },
    { id: 'root', component: 'Text', text: { '@path': deep } },
    {
      id: 'root',
      component: 'Button',
      text: 'Go',
      onPress: { functionCall: { '@call': 'clear', args: { path: `/${'x'.repeat(1025)}` } } },
    },
  ]) {
    const result = reader.apply(components(component))
    assert.ok(
      !result.ok && /at most 1024 characters and 32 segments/u.test(result.error),
      JSON.stringify(component).slice(0, 80),
    )
  }
  assert.ok(!reader.apply(data(deep, 1)).ok)
  assert.deepEqual(texts(tree(reader)), ['Kept'])
})

test('a template reads its key path once, and charges each item by the path’s segments', () => {
  const key = Array.from({ length: 32 }, (_, index) => `k${index}`).join('/')
  const nested = (value: unknown) =>
    key
      .split('/')
      .reverse()
      .reduce<unknown>((inner, segment) => ({ [segment]: inner }), value)
  const lanes = Array.from({ length: 40 }, (_, index) => `l${index}`)
  const { reader } = open(
    // Each item has the whole path, ending in null, so it is read to the end and then left out.
    create({ items: Array.from({ length: 1000 }, () => nested(null)) }),
    components(
      { id: 'root', component: 'Stack', children: lanes },
      ...lanes.map((id) => ({ id, component: 'Stack', children: { componentId: 'row', path: '/items', key } })),
      { id: 'row', component: 'Separator', visible: false },
    ),
  )
  // 40 lists of 1,000 items whose key is 32 segments deep: 1.3 million steps, past the budget.
  const view = reader.view()
  assert.ok(!view.ok && /more work to draw than BuildDog allows/u.test(view.error))
})

test('the number and plural formats reuse their formatters', () => {
  const OriginalNumber = Intl.NumberFormat
  const OriginalPlural = Intl.PluralRules
  let made = 0
  const counting = <T extends new (...args: never[]) => object>(Original: T): T => {
    const wrapped = function (...args: ConstructorParameters<T>) {
      made += 1
      return new Original(...args)
    } as unknown as T
    Object.assign(wrapped, Original)
    return wrapped
  }
  Intl.NumberFormat = counting(OriginalNumber)
  ;(Intl as { PluralRules: typeof Intl.PluralRules }).PluralRules = counting(OriginalPlural)
  try {
    const reader = createSurfaceReader({ send: () => {}, locale: 'en-US' })
    assert.ok(
      reader.apply([
        create({ items: Array.from({ length: 50 }, (_, index) => ({ id: `i${index}`, n: index })) }),
        components(
          { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/items', key: 'id' } },
          { id: 'row', component: 'Row', children: ['number', 'money', 'plural'] },
          { id: 'number', component: 'Text', text: { '@call': 'formatNumber', args: { value: { '@path': 'n' } } } },
          {
            id: 'money',
            component: 'Text',
            text: { '@call': 'formatCurrency', args: { value: { '@path': 'n' }, currency: 'EUR' } },
          },
          {
            id: 'plural',
            component: 'Text',
            text: { '@call': 'pluralize', args: { value: { '@path': 'n' }, one: 'one', other: 'many' } },
          },
        ),
      ]).ok,
    )
    const drawn = tree(reader)
    assert.deepEqual(texts(drawn.children[1] as ComponentNode), ['1', '€1.00', 'one'])
    assert.ok(made <= 3, `made ${made} formatters`)
  } finally {
    Intl.NumberFormat = OriginalNumber
    ;(Intl as { PluralRules: typeof Intl.PluralRules }).PluralRules = OriginalPlural
  }
})
