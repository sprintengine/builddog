// What the interactive components do on the viewer's side with no round trip:
// an overlay's open state is the viewer's own data, which the component
// writes as the person opens or closes it; a value control writes its binding
// at once and sends nothing; and the functions that open a link, a chat or a
// file ask the client, from a press. The worker sees only the actions.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { SurfaceUp } from '../../extension-sdk/src/surfaces/envelope.js'
import type { ComponentChild, ComponentNode } from '../../extension-sdk/src/components/tree.js'
import { createSurfaceReader, type SurfaceFileTarget, type SurfaceReader } from '../src/index.js'
import { createFakeWorker } from './fakeWorker.js'

const CATALOG = 'builddog/catalog/9'

function open(
  dataModel: Record<string, unknown>,
  components: unknown[],
): { reader: SurfaceReader; sent: SurfaceUp[]; opened: unknown[] } {
  const sent: SurfaceUp[] = []
  const opened: unknown[] = []
  const reader = createSurfaceReader({
    send: (up) => sent.push(up),
    openUrl: (url) => opened.push({ url }),
    openChat: (chat) => opened.push({ chat }),
    openFile: (file: SurfaceFileTarget) => opened.push(file),
    quoteInChat: (quote) => opened.push({ quote }),
  })
  const created = reader.receive({
    surface: 'panel',
    revision: 1,
    appliedEdit: 0,
    messages: [{ version: '1.0', createSurface: { surfaceId: 'panel', catalogId: CATALOG, dataModel, components } }],
  })
  assert.ok(created.ok, created.ok ? '' : created.error)
  return { reader, sent, opened }
}

function tree(reader: SurfaceReader): ComponentNode {
  const view = reader.view()
  assert.ok(view.ok, view.ok ? '' : view.error)
  return view.tree as ComponentNode
}

function find(root: ComponentChild | null, type: string, key?: string): ComponentNode | undefined {
  const pending: (ComponentChild | null)[] = [root]
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
    if (next === null || typeof next === 'string') continue
    if (next.type === type && (key === undefined || next.key === key)) return next as ComponentNode
    pending.push(...next.children)
  }
  return undefined
}

const callback = (node: ComponentNode | undefined, prop: string): string => {
  const value = node?.props[prop] as { $callback?: string } | undefined
  assert.ok(value?.$callback, `${node?.type} has ${prop}`)
  return value.$callback
}

/** A press that the window granted a gesture, as its stationary rule does for a control that stood still. */
const press = (reader: SurfaceReader, type: string, prop: string, key?: string, args: unknown[] = []) =>
  reader.dispatch(callback(find(tree(reader), type, key), prop), args, { gesture: true })

const DRAWER = [
  { id: 'root', component: 'Stack', children: ['details', 'drawer'] },
  {
    id: 'details',
    component: 'Button',
    text: 'Details',
    onPress: { functionCall: { '@call': 'set', args: { path: '/view/drawer', value: true } } },
  },
  { id: 'drawer', component: 'Drawer', title: 'Details', open: { '@path': '/view/drawer' }, children: ['body'] },
  { id: 'body', component: 'Text', text: 'Inside' },
]

test('a Drawer opens by set and closes as the person closes it, in the viewer’s own data, and nothing is sent', () => {
  const { reader, sent } = open({ view: { drawer: false } }, DRAWER)
  assert.equal(find(tree(reader), 'Drawer')!.props.open, false)
  press(reader, 'Button', 'onPress')
  assert.equal(find(tree(reader), 'Drawer')!.props.open, true)
  // The window's close (Escape, the scrim, its button) comes back as onClose, numbered.
  reader.dispatch(callback(find(tree(reader), 'Drawer'), 'onClose'), [], { edit: 1 })
  assert.equal(reader.read('/view/drawer'), false)
  const drawer = find(tree(reader), 'Drawer')!
  assert.equal(drawer.props.open, false)
  assert.equal(drawer.props.$edit, 1, 'the close is acknowledged at once')
  assert.deepEqual(sent, [])
})

test('a Dialog’s confirm goes to the worker and closes the dialog here at once; its cancel only closes it', () => {
  const { reader, sent } = open({ view: { confirm: true }, task: 'a' }, [
    {
      id: 'root',
      component: 'Dialog',
      title: 'Delete the task?',
      open: { '@path': '/view/confirm' },
      confirmLabel: 'Delete',
      cancelLabel: 'Keep it',
      onConfirm: { event: { name: 'task.delete', context: { id: { '@path': '/task' } } } },
    },
  ])
  press(reader, 'Dialog', 'onConfirm')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.edit, 1, 'every action is numbered, so the worker can answer it')
  assert.deepEqual(reader.pendingEdits, [], 'a confirm changes no shared data here, so nothing waits')
  assert.deepEqual((sent[0]!.message as { action: { context: unknown } }).action.context, { id: 'a' })
  assert.equal(reader.read('/view/confirm'), false)
  reader.dispatch(callback(find(tree(reader), 'Dialog'), 'onClose'), [], { edit: 1 })
  assert.equal(sent.length, 1, 'a close sends nothing')
})

test('a Menu whose open is bound opens and closes in the viewer’s data, and sends nothing', () => {
  const { reader, sent } = open({ view: {} }, [
    { id: 'root', component: 'Menu', label: 'Actions', open: { '@path': '/view/actions' }, children: ['more', 'item'] },
    { id: 'more', component: 'IconButton', icon: 'more', label: 'More' },
    { id: 'item', component: 'MenuItem', label: 'Archive', onSelect: { event: { name: 'archive' } } },
  ])
  press(reader, 'Menu', 'onOpenChange', undefined, [true])
  assert.equal(reader.read('/view/actions'), true)
  assert.equal(find(tree(reader), 'Menu')!.props.open, true)
  press(reader, 'Menu', 'onOpenChange', undefined, [false])
  assert.equal(reader.read('/view/actions'), false)
  assert.deepEqual(sent, [])
})

test('an overlay’s open is bound under /view, and a Dialog or a Drawer must bind it', () => {
  const reader = createSurfaceReader({ send: () => {} })
  const outside = reader.apply({
    version: '1.0',
    createSurface: {
      surfaceId: 'panel',
      catalogId: CATALOG,
      components: [{ id: 'root', component: 'Drawer', title: 'Details', open: { '@path': '/tasks/open' } }],
    },
  })
  assert.deepEqual(outside, {
    ok: false,
    error:
      'The Drawer "root" binds its open to a path under /view, the viewer\'s own data, such as {"@path": "/view/details"}.',
  })
  const unbound = reader.apply({
    version: '1.0',
    createSurface: {
      surfaceId: 'panel',
      catalogId: CATALOG,
      components: [{ id: 'root', component: 'Dialog', title: 'Sure?', open: true }],
    },
  })
  assert.equal(unbound.ok, false)
  const none = reader.apply({
    version: '1.0',
    createSurface: {
      surfaceId: 'panel',
      catalogId: CATALOG,
      components: [{ id: 'root', component: 'Dialog', title: 'Sure?' }],
    },
  })
  assert.equal(none.ok, false)
})

const FORM = [
  { id: 'root', component: 'Stack', children: ['title', 'when', 'agent', 'kind', 'urgent', 'add'] },
  { id: 'title', component: 'Input', label: 'Title', value: { '@path': '/view/draft/title' } },
  { id: 'when', component: 'DateTimeInput', label: 'Due', value: { '@path': '/view/draft/due' } },
  {
    id: 'agent',
    component: 'AgentPicker',
    label: 'Agent',
    cli: { '@path': '/view/draft/cli' },
    model: { '@path': '/view/draft/model' },
  },
  {
    id: 'kind',
    component: 'RadioGroup',
    label: 'Kind',
    options: [
      { value: 'bug', label: 'Bug' },
      { value: 'task', label: 'Task' },
    ],
    value: { '@path': '/view/draft/kind' },
  },
  { id: 'urgent', component: 'Checkbox', label: 'Urgent', checked: { '@path': '/view/draft/urgent' } },
  {
    id: 'add',
    component: 'Button',
    text: 'Add',
    onPress: { event: { name: 'task.add', context: { draft: { '@path': '/view/draft' } } } },
  },
]

test('the inputs and pickers write the viewer’s own data at once, send nothing, and the next action carries the values', () => {
  const worker = createFakeWorker({ surface: 'panel', components: FORM, data: { view: { draft: {} }, tasks: [] } })
  const viewer = worker.connect()
  const { reader } = viewer
  const edit = (type: string, value: unknown) =>
    reader.dispatch(callback(find(tree(reader), type), 'onChange'), [value], { edit: 1 })
  edit('Input', 'Ship it')
  edit('DateTimeInput', Date.UTC(2026, 11, 24, 9))
  edit('AgentPicker', { cli: 'codex', model: 'gpt-6' })
  edit('RadioGroup', 'bug')
  edit('Checkbox', true)
  assert.equal(viewer.up.length, 0, 'nothing is sent while the person fills the form')
  // The worker's own updates to shared data meanwhile leave the draft alone.
  worker.update('/tasks', [{ id: 'old', title: 'Older' }])
  viewer.deliverDown()
  const draft = {
    title: 'Ship it',
    due: Date.UTC(2026, 11, 24, 9),
    cli: 'codex',
    model: 'gpt-6',
    kind: 'bug',
    urgent: true,
  }
  assert.deepEqual(reader.read('/view/draft'), draft)
  press(reader, 'Button', 'onPress')
  assert.equal(viewer.up.length, 1)
  assert.deepEqual((viewer.up[0]!.message as { action: { context: unknown } }).action.context, { draft })
})

test('a Timeline’s bound selection is the key that the person pressed, written here at once', () => {
  const { reader, sent } = open({ view: {}, work: [{ key: 'a', title: 'A' }] }, [
    {
      id: 'root',
      component: 'Timeline',
      label: 'Work',
      items: { '@path': '/work' },
      selected: { '@path': '/view/step' },
    },
  ])
  assert.equal(tree(reader).props.selected, '')
  reader.dispatch(callback(tree(reader), 'onSelect'), [{ key: 'a' }], { edit: 1 })
  assert.equal(tree(reader).props.selected, 'a')
  assert.equal(tree(reader).props.$edit, 1)
  assert.equal(sent.length, 0)
})

test('openUrl, openChat and openFile ask the client from a granted press, with what they name', () => {
  const { reader, opened, sent } = open({ chat: 'agent-7', file: 'src/index.ts' }, [
    { id: 'root', component: 'Stack', children: ['link', 'chat', 'file', 'line', 'bad', 'named', 'namedFile'] },
    {
      id: 'link',
      component: 'Button',
      text: 'Docs',
      onPress: { functionCall: { '@call': 'openUrl', args: { url: 'https://example.com/docs' } } },
    },
    {
      id: 'chat',
      component: 'Button',
      text: 'Chat',
      onPress: { functionCall: { '@call': 'openChat', args: { id: { '@path': '/chat' } } } },
    },
    {
      id: 'file',
      component: 'Button',
      text: 'File',
      onPress: { functionCall: { '@call': 'openFile', args: { path: { '@path': '/file' } } } },
    },
    {
      id: 'line',
      component: 'Button',
      text: 'Line',
      onPress: { functionCall: { '@call': 'openFile', args: { path: 'README.md', line: 12, column: 3 } } },
    },
    {
      id: 'bad',
      component: 'Button',
      text: 'A column with no line',
      onPress: { functionCall: { '@call': 'openFile', args: { path: 'README.md', column: 3 } } },
    },
    {
      id: 'named',
      component: 'Button',
      text: 'A chat of another workspace',
      onPress: { functionCall: { '@call': 'openChat', args: { id: 'agent-2', workspaceId: 'ws-2' } } },
    },
    {
      id: 'namedFile',
      component: 'Button',
      text: 'A file of another workspace',
      onPress: { functionCall: { '@call': 'openFile', args: { path: 'a.ts', line: 4, workspaceId: 'ws-2' } } },
    },
  ])
  // A press that the window did not grant opens nothing.
  for (const key of ['link', 'chat', 'file', 'line'])
    reader.dispatch(callback(find(tree(reader), 'Button', key), 'onPress'), [])
  assert.deepEqual(opened, [])
  for (const key of ['link', 'chat', 'file', 'line', 'bad', 'named', 'namedFile'])
    press(reader, 'Button', 'onPress', key)
  assert.deepEqual(opened, [
    { url: 'https://example.com/docs' },
    { chat: { id: 'agent-7' } },
    { path: 'src/index.ts' },
    { path: 'README.md', line: 12, column: 3 },
    { chat: { id: 'agent-2', workspaceId: 'ws-2' } },
    { workspaceId: 'ws-2', path: 'a.ts', line: 4 },
  ])
  assert.deepEqual(sent, [])
})

const DETAIL = [
  { id: 'root', component: 'Stack', children: ['show', 'drawer', 'draft'] },
  {
    id: 'show',
    component: 'Button',
    text: 'Details',
    onPress: { functionCall: { '@call': 'set', args: { path: '/view/open', value: true } } },
  },
  {
    id: 'drawer',
    component: 'Drawer',
    title: { '@path': '/view/detail/title' },
    open: { '@path': '/view/open' },
    children: ['body'],
  },
  { id: 'body', component: 'Text', text: { '@path': '/view/detail/title' } },
  { id: 'draft', component: 'Input', label: 'Comment', value: { '@path': '/view/comment' } },
]

test('the worker may write the viewer’s /view: it wins at the paths that it writes, and the viewer keeps the rest', () => {
  const worker = createFakeWorker({
    surface: 'panel',
    components: DETAIL,
    data: { tasks: [{ id: 'a', title: 'Alpha' }], view: { detail: { id: 'a', title: 'Alpha' } } },
  })
  const viewer = worker.connect()
  const { reader } = viewer
  // The person opens the drawer and starts a comment: both are the viewer's own.
  press(reader, 'Button', 'onPress')
  reader.dispatch(callback(find(tree(reader), 'Input'), 'onChange'), ['Looks good'], { edit: 1 })
  const own = { open: true, comment: 'Looks good' }

  // Another viewer renames the task, and the worker keeps this viewer's drawer fresh: a write below /view.
  worker.update('/view/detail/title', 'Alpha, renamed')
  viewer.deliverDown()
  assert.deepEqual(reader.read('/view'), { detail: { id: 'a', title: 'Alpha, renamed' }, ...own })
  assert.equal(find(tree(reader), 'Text')!.children[0], 'Alpha, renamed')

  // A write of /view as a whole is taken key by key.
  worker.update('/view', { detail: { id: 'a', title: 'Alpha, again' } })
  viewer.deliverDown()
  assert.deepEqual(reader.read('/view'), { detail: { id: 'a', title: 'Alpha, again' }, ...own })

  // So is a replacement of the whole model, and one with no view leaves the view as it was.
  worker.update('/', { tasks: [], view: { detail: { id: 'a', title: 'Alpha, last' } } })
  viewer.deliverDown()
  assert.deepEqual(reader.read('/view'), { detail: { id: 'a', title: 'Alpha, last' }, ...own })
  worker.update('/', { tasks: [] })
  viewer.deliverDown()
  assert.deepEqual(reader.read('/view'), { detail: { id: 'a', title: 'Alpha, last' }, ...own })

  // A resubscribe: the keys that the worker holds for the viewer win, and its own keys stay.
  worker.update('/view/detail', { id: 'a', title: 'Alpha, while away' })
  viewer.reconnect()
  assert.deepEqual(reader.read('/view'), { detail: { id: 'a', title: 'Alpha, while away' }, ...own })

  // The worker's write wins over the viewer's own value at that path, and the window can still close the drawer.
  reader.dispatch(callback(find(tree(reader), 'Drawer'), 'onClose'), [], { edit: 1 })
  assert.equal(reader.read('/view/open'), false)
  worker.update('/view/open', true)
  viewer.deliverDown()
  assert.equal(reader.read('/view/open'), true)
  reader.dispatch(callback(find(tree(reader), 'Drawer'), 'onClose'), [], { edit: 2 })
  assert.equal(reader.read('/view/open'), false)
  assert.equal(reader.read('/view/comment'), 'Looks good')
  assert.deepEqual(viewer.up, [])
})

test('an overlay’s close is the viewer’s own act: a close that calls a function is refused, so it cannot reopen itself', () => {
  const reader = createSurfaceReader({ send: () => {} })
  const reopens = reader.apply({
    version: '1.0',
    createSurface: {
      surfaceId: 'panel',
      catalogId: CATALOG,
      components: [
        {
          id: 'root',
          component: 'Drawer',
          title: 'Details',
          open: { '@path': '/view/drawer' },
          onClose: { functionCall: { '@call': 'set', args: { path: '/view/drawer', value: true } } },
        },
      ],
    },
  })
  assert.deepEqual(reopens, {
    ok: false,
    error:
      'The Drawer "root" is closed by the person, so its onClose is an event for the worker, or absent, and never a function call.',
  })
  const menu = reader.apply({
    version: '1.0',
    createSurface: {
      surfaceId: 'panel',
      catalogId: CATALOG,
      components: [
        {
          id: 'root',
          component: 'Menu',
          label: 'Actions',
          open: { '@path': '/view/menu' },
          onOpenChange: { functionCall: { '@call': 'openUrl', args: { url: 'https://example.com' } } },
          children: [],
        },
      ],
    },
  })
  assert.equal(menu.ok, false)
  const told = reader.apply({
    version: '1.0',
    createSurface: {
      surfaceId: 'panel',
      catalogId: CATALOG,
      dataModel: { view: { drawer: true } },
      components: [
        {
          id: 'root',
          component: 'Drawer',
          title: 'Details',
          open: { '@path': '/view/drawer' },
          onClose: { event: { name: 'details.closed' } },
        },
      ],
    },
  })
  assert.deepEqual(told, { ok: true })
})

test('an overlay with a bound open in an item of a list is refused, since one flag would open it on every item', () => {
  const reader = createSurfaceReader({ send: () => {} })
  const sentence =
    'The Drawer "details" is drawn in each item of a list, and its open is one path under /view, so it would open on every item at once. Keep one Drawer outside the list, and keep the chosen item under /view.'
  const inList = reader.apply({
    version: '1.0',
    createSurface: {
      surfaceId: 'panel',
      catalogId: CATALOG,
      components: [
        { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks', key: 'id' } },
        { id: 'row', component: 'Stack', children: ['title', 'details'] },
        { id: 'title', component: 'Text', text: { '@path': 'title' } },
        { id: 'details', component: 'Drawer', title: 'Details', open: { '@path': '/view/details' } },
      ],
    },
  })
  assert.deepEqual(inList, { ok: false, error: sentence })
  // One that a later message puts into an item is refused too, and the surface stays as it was.
  assert.ok(
    reader.apply({
      version: '1.0',
      createSurface: {
        surfaceId: 'panel',
        catalogId: CATALOG,
        components: [
          { id: 'root', component: 'Stack', children: { componentId: 'row', path: '/tasks', key: 'id' } },
          { id: 'row', component: 'Stack', children: ['title'] },
          { id: 'title', component: 'Text', text: { '@path': 'title' } },
        ],
      },
    }).ok,
  )
  const added = reader.apply({
    version: '1.0',
    updateComponents: {
      surfaceId: 'panel',
      components: [
        { id: 'row', component: 'Stack', children: ['title', 'details'] },
        { id: 'details', component: 'Drawer', title: 'Details', open: { '@path': '/view/details' } },
      ],
    },
  })
  assert.deepEqual(added, { ok: false, error: sentence })
})

test('openFile’s path is a file’s path, not a data path: a folder named prototype and a long path are taken', () => {
  const deep = `src/${'folder/'.repeat(200)}index.ts`
  const { reader, opened } = open({}, [
    { id: 'root', component: 'Stack', children: ['proto', 'deep'] },
    {
      id: 'proto',
      component: 'Button',
      text: 'Prototype',
      onPress: { functionCall: { '@call': 'openFile', args: { path: 'src/prototype/constructor.ts' } } },
    },
    {
      id: 'deep',
      component: 'Button',
      text: 'Deep',
      onPress: { functionCall: { '@call': 'openFile', args: { path: deep } } },
    },
  ])
  press(reader, 'Button', 'onPress', 'proto')
  press(reader, 'Button', 'onPress', 'deep')
  assert.deepEqual(opened, [{ path: 'src/prototype/constructor.ts' }, { path: deep }])
})

test('a value control whose bound path holds nothing shows empty, so the worker clears a form by removing it', () => {
  const bound = (component: string, prop: string, path: string, extra: Record<string, unknown> = {}) => ({
    id: path.slice(6),
    component,
    label: path.slice(6),
    [prop]: { '@path': path },
    ...extra,
  })
  const { reader } = open({ view: { draft: 'Half typed', done: true } }, [
    { id: 'root', component: 'Stack', children: ['draft', 'done', 'note', 'when', 'level'] },
    bound('Input', 'value', '/view/draft'),
    bound('Checkbox', 'checked', '/view/done'),
    bound('Textarea', 'value', '/view/note'),
    bound('DateTimeInput', 'value', '/view/when'),
    bound('Slider', 'value', '/view/level'),
  ])
  const props = (type: string) => find(tree(reader), type)!.props
  assert.equal(props('Input').value, 'Half typed')
  assert.equal(props('Textarea').value, '')
  assert.equal(props('DateTimeInput').value, null)
  // A Slider has no empty value, so it keeps what it shows.
  assert.equal(Object.hasOwn(props('Slider'), 'value'), false)
  const removed = reader.receive({
    surface: 'panel',
    revision: 2,
    appliedEdit: 0,
    messages: [
      { version: '1.0', updateDataModel: { surfaceId: 'panel', path: '/view/draft', value: null } },
      { version: '1.0', updateDataModel: { surfaceId: 'panel', path: '/view/done', value: null } },
    ],
  })
  assert.ok(removed.ok, removed.ok ? '' : removed.error)
  assert.equal(props('Input').value, '')
  assert.equal(props('Checkbox').checked, false)
})

test('a value control whose bound path holds nothing shows the default that it gives, before its empty value', () => {
  const { reader } = open({ view: {} }, [
    { id: 'root', component: 'Stack', children: ['on', 'more', 'name'] },
    { id: 'on', component: 'Switch', label: 'On', checked: { '@path': '/view/on' }, defaultChecked: true },
    {
      id: 'more',
      component: 'Collapsible',
      title: 'More',
      open: { '@path': '/view/more' },
      defaultOpen: true,
      children: ['inside'],
    },
    { id: 'inside', component: 'Text', text: 'Inside' },
    { id: 'name', component: 'Input', label: 'Name', value: { '@path': '/view/name' }, defaultValue: 'Ada' },
  ])
  const props = (type: string) => find(tree(reader), type)!.props
  assert.equal(props('Switch').checked, true)
  assert.equal(props('Collapsible').open, true)
  assert.equal(props('Input').value, 'Ada')
})

test('openChat names an item, and quoteInChat its text, from a granted press alone', () => {
  const press = (id: string, name: string, args: Record<string, unknown>) => ({
    id,
    component: 'Button',
    text: id,
    onPress: { functionCall: { '@call': name, args } },
  })
  const { reader, sent, opened } = open({ step: 'toolu_1', words: 'What it said' }, [
    { id: 'root', component: 'Stack', children: ['at', 'long', 'quote', 'blank'] },
    press('at', 'openChat', { id: 'agent-1', item: { '@path': '/step' } }),
    press('long', 'openChat', { id: 'agent-1', item: 'x'.repeat(257) }),
    press('quote', 'quoteInChat', { id: 'agent-1', workspaceId: 'ws-2', text: { '@path': '/words' } }),
    press('blank', 'quoteInChat', { id: 'agent-1', text: '  ' }),
  ])
  const buttons = tree(reader).children as ComponentNode[]
  const run = (index: number, gesture: boolean) =>
    reader.dispatch((buttons[index]!.props!.onPress as { $callback: string }).$callback, [], { gesture })
  for (const index of [0, 1, 2, 3]) run(index, false)
  assert.deepEqual(opened, [])
  for (const index of [0, 1, 2, 3]) run(index, true)
  assert.deepEqual(opened, [
    { chat: { id: 'agent-1', item: 'toolu_1' } },
    { quote: { id: 'agent-1', workspaceId: 'ws-2', text: 'What it said' } },
  ])
  assert.deepEqual(sent, [])
})
