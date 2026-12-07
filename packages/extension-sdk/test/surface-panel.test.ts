// A panel that the worker owns, driven through the seam that the host
// implements: viewers subscribe and receive the surface, changes to the
// shared model go out as the smallest partial updates, each viewer has its
// own view model, and numbered edits are answered in order.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  action,
  bind,
  Button,
  definePanel,
  each,
  List,
  ListItem,
  Stack,
  SURFACE_PANEL_LIMITS,
  Text,
  type SurfaceDown,
  type SurfaceInvoker,
  type SurfaceUp,
} from '../src/surfaces/index.js'
import { diffModel } from '../src/surfaces/model.js'
import { SURFACE_MESSAGE_LIMITS } from '../../surface-reader/src/index.js'
import { measureSurfaceValue } from '../src/surfaces/measure.js'

const OWNER: SurfaceInvoker = { clientId: 'owner', grants: [] }

const layout = Stack({
  children: [
    Text({ text: bind('/title') }),
    List({
      label: 'Tasks',
      children: each(
        '/tasks',
        'id',
        ListItem({ title: bind('title'), onPress: action('task.open', { context: { id: bind('id') } }) }),
      ),
    }),
    Button({ text: 'Add', onPress: action('task.add') }),
  ],
})

type Model = { title: string; tasks: Array<{ id: string; title: string }> }

function viewer(id: string, workspaceId: string | null = 'ws-1', invoker = OWNER) {
  const got: SurfaceDown[] = []
  return { info: { id, workspaceId, invoker, send: (down: SurfaceDown) => got.push(down) }, got }
}

const up = (
  surface: string,
  name: string,
  extra: Partial<SurfaceUp> = {},
  context: Record<string, unknown> = {},
): SurfaceUp => ({
  surface,
  revision: 0,
  message: {
    version: '1.0',
    action: { name, surfaceId: surface, sourceComponentId: 'root_2', timestamp: '2026-12-07T00:00:00.000Z', context },
  },
  ...extra,
})

test('a viewer that subscribes gets the shared model with its own view, then the layout', async () => {
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: (workspaceId) => ({ title: `Tasks of ${workspaceId}`, tasks: [] }),
    view: ({ args }) => ({ open: (args as string | undefined) ?? null }),
  })
  const one = viewer('v1')
  await panel.server.subscribe({ ...one.info, args: 't-7' })
  assert.equal(one.got.length, 2)
  assert.deepEqual(one.got[0], {
    surface: 'tasks@ws-1',
    revision: 0,
    appliedEdit: 0,
    message: {
      version: '1.0',
      createSurface: {
        surfaceId: 'tasks@ws-1',
        catalogId: 'builddog/catalog/7',
        dataModel: { title: 'Tasks of ws-1', tasks: [], view: { open: 't-7' } },
      },
    },
  })
  const components = (one.got[1]!.message as { updateComponents: { components: unknown[] } }).updateComponents
    .components
  assert.equal(components.length, 5)
})

test('a change goes out as the smallest updates, and a list is sent whole', () => {
  const before = { title: 'A', tasks: [{ id: 't1', title: 'One' }], meta: { a: 1, b: 2 } }
  assert.deepEqual(diffModel(before, { ...before, title: 'B' }), [{ path: '/title', value: 'B' }])
  assert.deepEqual(diffModel(before, { ...before, meta: { a: 1 } }), [{ path: '/meta/b', value: null }])
  assert.deepEqual(diffModel(before, { title: 'A', tasks: before.tasks }), [{ path: '/meta', value: null }])
  assert.deepEqual(diffModel(before, { ...before, tasks: [...before.tasks, { id: 't2', title: 'Two' }] }), [
    {
      path: '/tasks',
      value: [
        { id: 't1', title: 'One' },
        { id: 't2', title: 'Two' },
      ],
    },
  ])
  // An item of a list of the same length changes in place.
  assert.deepEqual(diffModel(before, { ...before, tasks: [{ id: 't1', title: 'Uno' }] }), [
    { path: '/tasks/0/title', value: 'Uno' },
  ])
  // A key with a slash is escaped.
  assert.deepEqual(diffModel({}, { 'a/b': 1 }), [{ path: '/a~1b', value: 1 }])
})

test('changes go out to every viewer of the workspace, with the revision growing', async () => {
  const panel = definePanel<Model>({ id: 'tasks', layout, load: () => ({ title: 'T', tasks: [] }) })
  const one = viewer('v1')
  const two = viewer('v2')
  const elsewhere = viewer('v3', 'ws-2')
  await panel.server.subscribe(one.info)
  await panel.server.subscribe(two.info)
  await panel.server.subscribe(elsewhere.info)
  panel.model('ws-1').update((model) => {
    model.title = 'Renamed'
    model.tasks.push({ id: 't1', title: 'One' })
  })
  await panel.settled()
  for (const each of [one, two]) {
    const sent = each.got.slice(2)
    assert.deepEqual(
      sent.map((down) => [down.revision, (down.message as { updateDataModel: unknown }).updateDataModel]),
      [
        [1, { surfaceId: 'tasks@ws-1', path: '/title', value: 'Renamed' }],
        [2, { surfaceId: 'tasks@ws-1', path: '/tasks', value: [{ id: 't1', title: 'One' }] }],
      ],
    )
  }
  assert.equal(elsewhere.got.length, 2, 'another workspace has its own model')
  assert.equal(panel.model('ws-1').revision, 2)
  assert.equal(panel.model('ws-1').read('/tasks/0/title'), 'One')
})

test('changes made close together go out together, at most once every flush interval', async () => {
  const panel = definePanel({ id: 'tasks', layout, load: () => ({ title: 'T', tasks: [] }) })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  const started = Date.now()
  for (let n = 0; n < 20; n++) panel.model('ws-1').write('/title', `Title ${n}`)
  await panel.settled()
  panel.model('ws-1').write('/title', 'Later')
  await panel.settled()
  const titles = one.got
    .slice(2)
    .map((down) => (down.message as { updateDataModel: { value: unknown } }).updateDataModel.value)
  assert.deepEqual(titles, ['Title 19', 'Later'])
  assert.ok(
    Date.now() - started >= SURFACE_PANEL_LIMITS.flushIntervalMs - 5,
    'the second flush waited for the interval',
  )
})

test('an action reaches its handler with the viewer, and writes only that viewer’s view', async () => {
  const heard: unknown[] = []
  let later: (() => void) | undefined
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: () => ({ title: 'T', tasks: [{ id: 't1', title: 'One' }] }),
    actions: {
      'task.open': ({ context, viewer: who, view, workspaceId, source, edit }) => {
        heard.push({ id: context.id, viewer: who.id, workspaceId, source, edit: edit.number })
        view.set('/view/open', context.id as string)
        // What it was handed still writes once the handler is done: the worker closes the drawer later.
        later = () => view.set('/view/open', null)
      },
    },
  })
  const one = viewer('v1')
  const two = viewer('v2')
  await panel.server.subscribe(one.info)
  await panel.server.subscribe(two.info)
  await panel.server.receive('v1', up('tasks@ws-1', 'task.open', { edit: 1 }, { id: 't1' }))
  await panel.settled()
  assert.deepEqual(heard, [{ id: 't1', viewer: 'v1', workspaceId: 'ws-1', source: 'root_2', edit: 1 }])
  assert.deepEqual(
    one.got.slice(2).map((down) => [down.appliedEdit, down.message]),
    [[1, { version: '1.0', updateDataModel: { surfaceId: 'tasks@ws-1', path: '/view/open', value: 't1' } }]],
  )
  assert.equal(two.got.length, 2, 'the other viewer keeps its own view')
  later!()
  await panel.settled()
  assert.deepEqual(one.got.at(-1)!.message, {
    version: '1.0',
    updateDataModel: { surfaceId: 'tasks@ws-1', path: '/view/open', value: null },
  })
  assert.throws(() => panel.model('ws-1').write('/view/open', 'x'), /each viewer's own data/u)
})

test('the worker writes one viewer’s view, or every view in a workspace, at any time', async () => {
  const panel = definePanel<Model>({ id: 'tasks', layout, view: () => ({ banner: '', draft: '' }) })
  const one = viewer('v1')
  const two = viewer('v2')
  const elsewhere = viewer('v3', 'ws-2')
  for (const each of [one, two, elsewhere]) await panel.server.subscribe(each.info)
  const updates = (got: SurfaceDown[]) =>
    got.slice(2).map((down) => (down.message as { updateDataModel: { path: string; value: unknown } }).updateDataModel)

  panel.view('v2').set('/view/banner', 'Your turn')
  panel.views('ws-1').set('/view/banner', 'Synced')
  await panel.settled()
  assert.deepEqual(updates(one.got), [{ surfaceId: 'tasks@ws-1', path: '/view/banner', value: 'Synced' }])
  assert.deepEqual(updates(two.got), [
    { surfaceId: 'tasks@ws-1', path: '/view/banner', value: 'Your turn' },
    { surfaceId: 'tasks@ws-1', path: '/view/banner', value: 'Synced' },
  ])
  assert.deepEqual(updates(elsewhere.got), [], 'another workspace is not written')

  // A write past the cap of a view writes no viewer at all.
  assert.throws(
    () => panel.views('ws-1').set('/view/banner', 'x'.repeat(SURFACE_PANEL_LIMITS.maxViewSize)),
    /larger than a panel's data may be/u,
  )
  assert.throws(() => panel.view('v1').set('/title', 'x'), /not under "\/view"/u)
  assert.throws(() => panel.view('nobody'), /No viewer "nobody"/u)
  // A viewer that went is not written; one that comes later starts from the panel's view.
  const writer = panel.view('v1')
  panel.server.unsubscribe('v1')
  writer.set('/view/banner', 'Gone')
  await panel.settled()
  assert.equal(one.got.length, 3)
})

test('every action is answered: applied with the change it made, or refused with a sentence', async () => {
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: () => ({ title: 'T', tasks: [{ id: 't1', title: 'One' }] }),
    actions: {
      'task.rename': ({ context, model, edit }) => {
        if (context.title === '') return edit.refuse('A task needs a title.')
        model.write('/tasks/0/title', context.title as string)
      },
      'task.add': () => {
        throw new Error('disk full')
      },
    },
  })
  const one = viewer('v1')
  const two = viewer('v2')
  await panel.server.subscribe(one.info)
  await panel.server.subscribe(two.info)
  const surface = 'tasks@ws-1'
  await panel.server.receive('v1', up(surface, 'task.rename', { edit: 1 }, { title: 'Uno' }))
  await panel.server.receive('v1', up(surface, 'task.rename', { edit: 2 }, { title: '' }))
  await panel.server.receive('v1', up(surface, 'task.add', { edit: 3 }))
  await panel.server.receive('v1', up(surface, 'task.nothing', { edit: 4 }))
  // A replay of an action already answered is not handled again, and one without a number cannot be answered.
  await panel.server.receive('v1', up(surface, 'task.rename', { edit: 1 }, { title: 'Again' }))
  await panel.server.receive('v1', up(surface, 'task.rename', {}, { title: 'Unnumbered' }))
  await panel.settled()
  assert.deepEqual(
    one.got.slice(2).map(({ appliedEdit, refused, revision, message }) => ({
      appliedEdit,
      revision,
      ...(refused ? { refused } : {}),
      ...(message ? { path: (message as { updateDataModel: { path: string } }).updateDataModel.path } : {}),
    })),
    [
      { appliedEdit: 1, revision: 1, path: '/tasks/0/title' },
      { appliedEdit: 2, revision: 1, refused: 'A task needs a title.' },
      { appliedEdit: 3, revision: 1, refused: 'The extension could not do this.' },
      { appliedEdit: 4, revision: 1, refused: 'This panel cannot do that.' },
    ],
  )
  // The other viewer sees the change, with its own (no) edits.
  assert.deepEqual(
    two.got.slice(2).map(({ appliedEdit, revision }) => ({ appliedEdit, revision })),
    [{ appliedEdit: 0, revision: 1 }],
  )
  assert.equal(panel.model('ws-1').read('/tasks/0/title'), 'Uno')
})

test("a viewer that subscribes again starts its count of actions again, as the reader's snapshot does", async () => {
  const panel = definePanel({ id: 'tasks', layout, actions: { 'task.add': () => undefined } })
  const first = viewer('v1')
  await panel.server.subscribe(first.info)
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 1 }))
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 2 }))
  await panel.settled()
  assert.equal(first.got.at(-1)!.appliedEdit, 2)
  panel.server.unsubscribe('v1')
  const again = viewer('v1')
  await panel.server.subscribe(again.info)
  assert.deepEqual(
    again.got.map((down) => down.appliedEdit),
    [0, 0],
  )
  // Its first action is numbered one again, and it is handled.
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 1 }))
  await panel.settled()
  assert.equal(again.got.at(-1)!.appliedEdit, 1)
})

test('a viewer that may only look cannot act', async () => {
  let ran = false
  const panel = definePanel({ id: 'tasks', layout, actions: { 'task.add': () => void (ran = true) } })
  const phone = viewer('v1', 'ws-1', { clientId: 'phone-1', deviceName: 'android-phone', grants: ['extension:read'] })
  await panel.server.subscribe(phone.info)
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 1 }))
  await panel.settled()
  assert.equal(ran, false)
  assert.equal(phone.got.at(-1)!.refused, 'android-phone may look at this panel but not change it.')
})

test('a shared model is held to its limits, and the snapshot always fits one message', async () => {
  const panel = definePanel({ id: 'tasks', layout })
  assert.throws(
    () => panel.model('ws-1').write('/blob', 'x'.repeat(SURFACE_PANEL_LIMITS.maxSharedSize)),
    /larger than a panel's data may be/u,
  )
  assert.throws(() => panel.model('ws-1').set({ view: {} } as never), /"view" of a panel's data is each viewer's own/u)
  assert.throws(() => panel.model('ws-1').write('/when', new Date() as never), /not a plain object/u)
  // The largest model and view that the limits allow still fit one createSurface message.
  const shared = { blob: 'x'.repeat(SURFACE_PANEL_LIMITS.maxSharedSize - 64) }
  const view = { note: 'y'.repeat(SURFACE_PANEL_LIMITS.maxViewSize - 64) }
  panel.model('ws-1').set(shared)
  const one = viewer('v1')
  const big = definePanel({ id: 'big', layout, view: () => view, load: () => shared })
  await big.server.subscribe(one.info)
  const size = measureSurfaceValue(one.got[0]!.message).size
  assert.ok(size <= SURFACE_MESSAGE_LIMITS.maxSize, `${size} fits`)
})

test('reopening a viewer starts its view again from the new argument, and a new layout replaces what changed', async () => {
  const panel = definePanel({ id: 'tasks', layout, view: ({ args }) => ({ open: (args as string) ?? null }) })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  await panel.server.reopen('v1', 't-9')
  await panel.settled()
  assert.deepEqual(one.got.at(-1)!.message, {
    version: '1.0',
    updateDataModel: { surfaceId: 'tasks@ws-1', path: '/view', value: { open: 't-9' } },
  })
  panel.setLayout(
    Stack({
      children: [
        Text({ text: bind('/title'), muted: true }),
        List({
          label: 'Tasks',
          children: each(
            '/tasks',
            'id',
            ListItem({ title: bind('title'), onPress: action('task.open', { context: { id: bind('id') } }) }),
          ),
        }),
        Button({ text: 'Add', onPress: action('task.add') }),
      ],
    }),
  )
  const changed = (one.got.at(-1)!.message as { updateComponents: { components: Array<{ id: string }> } })
    .updateComponents.components
  assert.deepEqual(
    changed.map((each) => each.id),
    ['root_0'],
  )
  panel.server.unsubscribe('v1')
  panel.model('ws-1').write('/title', 'Gone')
  await panel.settled()
  assert.equal(panel.viewers().length, 0)
})
