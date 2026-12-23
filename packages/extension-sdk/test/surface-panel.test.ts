// A panel that the worker owns, driven through the seam that the host
// implements: viewers subscribe and receive the surface, changes to the
// shared model go out as the smallest partial updates, each viewer has its
// own view model, and numbered edits are answered in order.

import assert from 'node:assert/strict'

import { test, vi } from 'vitest'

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
import * as authoring from '../src/surfaces/index.js'
import { deepFreeze, diffModel } from '../src/surfaces/model.js'
import { SURFACE_ENVELOPE_MAX_MESSAGES, SURFACE_MESSAGE_LIMITS } from '../../surface-reader/src/index.js'
import { measureSurfaceValue } from '../src/surfaces/measure.js'
import * as jsonValue from '../src/json-value.js'

// The check of a JSON value, watched, so that a test can see what a write walks.
vi.mock('../src/json-value.js', async (original) => {
  const real = await original<typeof import('../src/json-value.js')>()
  return { ...real, jsonValueProblem: vi.fn(real.jsonValueProblem) }
})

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

/** Handlers that do nothing, for the actions that the layout sends, so that a test names only those that it watches. */
const quiet = { 'task.open': () => undefined, 'task.add': () => undefined }

type Model = { title: string; tasks: Array<{ id: string; title: string }> }

function viewer(id: string, workspaceId: string | null = 'ws-1', invoker = OWNER) {
  const got: SurfaceDown[] = []
  const closed = { count: 0 }
  return {
    info: {
      id,
      workspaceId,
      invoker,
      send: (down: SurfaceDown) => void got.push(down),
      close: () => void (closed.count += 1),
    },
    got,
    closed,
  }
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

/** The data updates that an envelope carries, in order. */
function updatesOf(down: SurfaceDown): Array<{ surfaceId: string; path: string; value: unknown }> {
  return (down.messages ?? []).map(
    (message) => (message as { updateDataModel: { surfaceId: string; path: string; value: unknown } }).updateDataModel,
  )
}

test('a viewer that subscribes gets the shared model with its own view, then the layout', async () => {
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: (workspaceId) => ({ title: `Tasks of ${workspaceId}`, tasks: [] }),
    view: ({ args }) => (args === undefined ? {} : { open: args as string }),
    actions: quiet,
  })
  const one = viewer('v1')
  await panel.server.subscribe({ ...one.info, args: 't-7' })
  // Two envelopes, since one holds at most one createSurface or updateComponents.
  assert.equal(one.got.length, 2)
  assert.deepEqual(one.got[0], {
    surface: 'tasks@ws-1',
    revision: 0,
    appliedEdit: 0,
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'tasks@ws-1',
          catalogId: 'builddog/catalog/10',
          dataModel: { title: 'Tasks of ws-1', tasks: [], view: { open: 't-7' } },
        },
      },
    ],
  })
  const components = (one.got[1]!.messages![0] as { updateComponents: { components: unknown[] } }).updateComponents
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
  const panel = definePanel<Model>({ id: 'tasks', layout, load: () => ({ title: 'T', tasks: [] }), actions: quiet })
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
    // One envelope, applied together, and one revision for the change.
    assert.deepEqual(
      each.got.slice(2).map((down) => [down.revision, updatesOf(down)]),
      [
        [
          1,
          [
            { surfaceId: 'tasks@ws-1', path: '/title', value: 'Renamed' },
            { surfaceId: 'tasks@ws-1', path: '/tasks', value: [{ id: 't1', title: 'One' }] },
          ],
        ],
      ],
    )
  }
  assert.equal(elsewhere.got.length, 2, 'another workspace has its own model')
  assert.equal(panel.model('ws-1').revision, 1)
  assert.equal(panel.model('ws-1').read('/tasks/0/title'), 'One')
})

test('changes made close together go out together, at most once every flush interval', async () => {
  const panel = definePanel({ id: 'tasks', layout, load: () => ({ title: 'T', tasks: [] }), actions: quiet })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  const started = Date.now()
  for (let n = 0; n < 20; n++) panel.model('ws-1').write('/title', `Title ${n}`)
  await panel.settled()
  panel.model('ws-1').write('/title', 'Later')
  await panel.settled()
  const titles = one.got.slice(2).flatMap((down) => updatesOf(down).map((update) => update.value))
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
      ...quiet,
      'task.open': ({ context, viewer: who, view, workspaceId, source, edit }) => {
        heard.push({ id: context.id, viewer: who.id, workspaceId, source, edit: edit.number })
        view.write('/view/open', context.id as string)
        // What it was handed still writes once the handler is done: the worker closes the drawer later.
        later = () => view.remove('/view/open')
      },
    },
  })
  const one = viewer('v1')
  const two = viewer('v2')
  await panel.server.subscribe(one.info)
  await panel.server.subscribe(two.info)
  await panel.server.receive('v1', up('tasks@ws-1', 'task.open', { edit: 1 }, { id: 't1' }), OWNER)
  await panel.settled()
  assert.deepEqual(heard, [{ id: 't1', viewer: 'v1', workspaceId: 'ws-1', source: 'root_2', edit: 1 }])
  assert.deepEqual(
    one.got.slice(2).map((down) => [down.appliedEdit, updatesOf(down)]),
    [[1, [{ surfaceId: 'tasks@ws-1', path: '/view/open', value: 't1' }]]],
  )
  assert.equal(two.got.length, 2, 'the other viewer keeps its own view')
  later!()
  await panel.settled()
  assert.deepEqual(updatesOf(one.got.at(-1)!), [{ surfaceId: 'tasks@ws-1', path: '/view/open', value: null }])
  assert.throws(() => panel.model('ws-1').write('/view/open', 'x'), /each viewer's own data/u)
})

test('the worker writes one viewer’s view, or every view in a workspace, at any time', async () => {
  const panel = definePanel<Model>({ id: 'tasks', layout, view: () => ({ banner: '', draft: '' }), actions: quiet })
  const one = viewer('v1')
  const two = viewer('v2')
  const elsewhere = viewer('v3', 'ws-2')
  for (const each of [one, two, elsewhere]) await panel.server.subscribe(each.info)
  const updates = (got: SurfaceDown[]) => got.slice(2).flatMap(updatesOf)

  panel.view('v2').write('/view/banner', 'Your turn')
  panel.views('ws-1').write('/view/banner', 'Synced')
  await panel.settled()
  assert.deepEqual(updates(one.got), [{ surfaceId: 'tasks@ws-1', path: '/view/banner', value: 'Synced' }])
  assert.deepEqual(updates(two.got), [
    { surfaceId: 'tasks@ws-1', path: '/view/banner', value: 'Your turn' },
    { surfaceId: 'tasks@ws-1', path: '/view/banner', value: 'Synced' },
  ])
  assert.deepEqual(updates(elsewhere.got), [], 'another workspace is not written')

  // A write past the cap of a view writes no viewer at all.
  assert.throws(
    () => panel.views('ws-1').write('/view/banner', 'x'.repeat(SURFACE_PANEL_LIMITS.maxViewSize)),
    /larger than a panel's data may be/u,
  )
  assert.throws(() => panel.view('v1').write('/title', 'x'), /not under "\/view"/u)
  assert.throws(() => panel.view('nobody'), /No viewer "nobody"/u)
  // A viewer that went is not written; one that comes later starts from the panel's view.
  const writer = panel.view('v1')
  panel.server.unsubscribe('v1')
  writer.write('/view/banner', 'Gone')
  await panel.settled()
  assert.equal(one.got.length, 3)
})

test('every action is answered: applied with the change it made, or refused with a sentence', async () => {
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: () => ({ title: 'T', tasks: [{ id: 't1', title: 'One' }] }),
    actions: {
      ...quiet,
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
  await panel.server.receive('v1', up(surface, 'task.rename', { edit: 1 }, { title: 'Uno' }), OWNER)
  await panel.server.receive('v1', up(surface, 'task.rename', { edit: 2 }, { title: '' }), OWNER)
  await panel.server.receive('v1', up(surface, 'task.add', { edit: 3 }), OWNER)
  await panel.server.receive('v1', up(surface, 'task.nothing', { edit: 4 }), OWNER)
  // A replay of an action already answered is not handled again, and one without a number cannot be answered.
  await panel.server.receive('v1', up(surface, 'task.rename', { edit: 1 }, { title: 'Again' }), OWNER)
  await panel.server.receive('v1', up(surface, 'task.rename', {}, { title: 'Unnumbered' }), OWNER)
  await panel.settled()
  assert.deepEqual(
    one.got.slice(2).map((down) => ({
      appliedEdit: down.appliedEdit,
      revision: down.revision,
      ...(down.refused ? { refused: down.refused } : {}),
      ...(down.messages ? { paths: updatesOf(down).map((update) => update.path) } : {}),
    })),
    [
      { appliedEdit: 1, revision: 1, paths: ['/tasks/0/title'] },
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

test('a flush is one envelope a viewer: a refusal ends it, and past 256 messages the model goes whole', async () => {
  const panel = definePanel<Model & Record<string, unknown>>({
    id: 'tasks',
    layout,
    load: () => ({ title: 'T', tasks: [] }),
    view: () => ({ open: '' }),
    actions: {
      ...quiet,
      'task.rename': ({ context, model, view, edit }) => {
        if (context.title === '') return edit.refuse('A task needs a title.')
        model.write('/title', context.title as string)
        view.write('/view/open', context.title as string)
      },
    },
  })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  const surface = 'tasks@ws-1'
  // Three actions in one flush: applied, refused, applied. A number may be skipped.
  void panel.server.receive('v1', up(surface, 'task.rename', { edit: 1 }, { title: 'A' }), OWNER)
  void panel.server.receive('v1', up(surface, 'task.rename', { edit: 2 }, { title: '' }), OWNER)
  void panel.server.receive('v1', up(surface, 'task.rename', { edit: 4 }, { title: 'B' }), OWNER)
  await panel.settled()
  assert.deepEqual(
    one.got.slice(2).map((down) => ({
      appliedEdit: down.appliedEdit,
      revision: down.revision,
      ...(down.refused ? { refused: down.refused } : {}),
      paths: updatesOf(down).map((update) => `${update.path}=${String(update.value)}`),
    })),
    [
      { appliedEdit: 1, revision: 1, paths: ['/title=B', '/view/open=A'] },
      { appliedEdit: 2, revision: 1, refused: 'A task needs a title.', paths: [] },
      { appliedEdit: 4, revision: 1, paths: ['/view/open=B'] },
    ],
  )

  // A change of more than 256 paths goes as one update of the whole model, which leaves the view alone.
  panel.model('ws-1').update((draft) => {
    for (let n = 0; n < 300; n++) draft[`k${n}`] = n
  })
  await panel.settled()
  const last = one.got.at(-1)!
  assert.equal(last.revision, 2)
  assert.deepEqual(
    updatesOf(last).map((update) => update.path),
    ['/'],
  )
  assert.equal((updatesOf(last)[0]!.value as Record<string, unknown>).k299, 299)
})

test("a viewer that subscribes again starts its count of actions again, as the reader's snapshot does", async () => {
  const panel = definePanel({
    id: 'tasks',
    layout,
    actions: {
      ...quiet,
      'task.add': () => undefined,
    },
  })
  const first = viewer('v1')
  await panel.server.subscribe(first.info)
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 1 }), OWNER)
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 2 }), OWNER)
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
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 1 }), OWNER)
  await panel.settled()
  assert.equal(again.got.at(-1)!.appliedEdit, 1)
})

test('a viewer whose connection throws is let go, and the others of the flush still get theirs', async () => {
  const panel = definePanel<Model>({ id: 'tasks', layout, load: () => ({ title: 'T', tasks: [] }), actions: quiet })
  const broken = viewer('v1')
  const after = viewer('v2')
  await panel.server.subscribe(broken.info)
  await panel.server.subscribe(after.info)
  broken.info.send = () => {
    throw new Error('the socket closed')
  }
  // A close that throws too does not stop the flush.
  broken.info.close = () => {
    broken.closed.count += 1
    throw new Error('the host is gone')
  }
  const errors = console.error
  console.error = () => undefined
  try {
    panel.model('ws-1').write('/title', 'Renamed')
    // settled() resolves: the flush let its waiters go even though one send threw.
    await panel.settled()
  } finally {
    console.error = errors
  }
  assert.deepEqual(updatesOf(after.got.at(-1)!), [{ surfaceId: 'tasks@ws-1', path: '/title', value: 'Renamed' }])
  assert.deepEqual(
    panel.viewers().map((each) => each.id),
    ['v2'],
  )
  assert.equal(broken.closed.count, 1, 'the host is told to subscribe it again')
  // Later flushes reach the viewer that is left.
  panel.model('ws-1').write('/title', 'Again')
  await panel.settled()
  assert.equal(updatesOf(after.got.at(-1)!)[0]!.value, 'Again')
})

/** A layout of `count` texts whose ids start with `prefix`. */
const manyTexts = (prefix: string, count: number) =>
  Stack({ children: Array.from({ length: count }, (_, index) => Text({ id: `${prefix}${index}`, text: 'x' })) })

const kinds = (got: SurfaceDown[]) =>
  got.map((down) => (down.messages ?? []).map((message) => Object.keys(message).find((key) => key !== 'version')))

test('a layout past what a reader holds closes the subscription, and nothing queued before it is handled or answered', async () => {
  let release!: () => void
  const handled: number[] = []
  const panel = definePanel({
    id: 'tasks',
    layout: manyTexts('a', 3000),
    actions: {
      go: async ({ edit }) => {
        handled.push(edit.number)
        if (edit.number === 1) await new Promise<void>((resolve) => (release = resolve))
      },
    },
  })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  // The first action is running, and the second waits behind it.
  const first = panel.server.receive('v1', up('tasks@ws-1', 'go', { edit: 1 }), OWNER)
  const second = panel.server.receive('v1', up('tasks@ws-1', 'go', { edit: 2 }), OWNER)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const before = one.got.length
  // 6,000 ids would pass what a reader holds: the panel closes the subscription and sends no second snapshot.
  panel.setLayout(manyTexts('b', 3000))
  assert.equal(one.closed.count, 1)
  assert.deepEqual(panel.viewers(), [])
  // The host subscribes the viewer again under a new id, which starts its own count.
  const again = viewer('v1~2')
  await panel.server.subscribe(again.info)
  assert.deepEqual(kinds(again.got), [['createSurface'], ['updateComponents']])
  release()
  await Promise.all([first, second])
  await panel.settled()
  assert.deepEqual(handled, [1], 'the queued action is not handled')
  assert.equal(one.got.length, before, 'nothing more goes to the closed subscription')
  assert.deepEqual(
    again.got.map((down) => down.appliedEdit),
    [0, 0],
  )
  // The new subscription's first action is numbered one, and it is handled and answered.
  await panel.server.receive('v1~2', up('tasks@ws-1', 'go', { edit: 1 }), OWNER)
  await panel.settled()
  assert.deepEqual(handled, [1, 1])
  assert.equal(again.got.at(-1)!.appliedEdit, 1)
})

test('a new layout closes the subscription once the ids that the reader holds would pass 5,000', async () => {
  const panel = definePanel({ id: 'tasks', layout: manyTexts('a', 2000) })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  // The reader holds every id sent since its snapshot: 4,000, then 6,000.
  panel.setLayout(manyTexts('b', 2000))
  assert.deepEqual(kinds(one.got.slice(2)), [['updateComponents']])
  assert.equal(one.closed.count, 0)
  panel.setLayout(manyTexts('c', 2000))
  assert.equal(one.got.length, 3, 'no second snapshot goes to one subscription')
  assert.equal(one.closed.count, 1)
})

test('data that the reader cannot hold is refused at the write, with a sentence', async () => {
  const panel = definePanel({ id: 'tasks', layout, view: () => ({}), actions: quiet })
  const model = panel.model('ws-1')
  assert.throws(() => model.write('/a/__proto__/b', 1), /passes through __proto__, constructor or prototype/u)
  assert.throws(() => model.replace({ constructor: 1 } as never), /__proto__, constructor and prototype are keys/u)
  assert.throws(
    () => model.write('/a', JSON.parse('{"x": {"__proto__": 1}}') as never),
    /holds the key at \/a\/x\/__proto__/u,
  )
  assert.throws(() => model.write(`/${Array.from({ length: 33 }, () => 'a').join('/')}`, 1), /32 segments/u)
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  assert.throws(() => panel.view('v1').write('/view/prototype', 1), /passes through __proto__/u)
  assert.throws(() => panel.view('v1').write('/view/a', { prototype: 1 }), /keys that a panel's data cannot hold/u)
  // A list whose changed item is past the reader's highest index is sent whole.
  const long = Array.from({ length: 10_002 }, (_, index) => index)
  const changed = [...long]
  changed[10_001] = -1
  assert.deepEqual(
    diffModel({ list: long }, { list: changed }).map((patch) => patch.path),
    ['/list'],
  )
})

test('null, which removes a key on the way to a viewer, is refused in a model or a view with a sentence', async () => {
  const panel = definePanel({
    id: 'tasks',
    layout,
    view: ({ args }) => (args === 'bad' ? { open: null } : {}),
    actions: quiet,
  })
  const model = panel.model('ws-1')
  assert.throws(() => model.write('/title', null as never), /cannot be written as null.*use remove\("\/title"\)/u)
  assert.throws(() => model.replace({ a: { b: [1, null] } } as never), /holds null at \/a\/b\/1/u)
  assert.throws(() => model.update(() => ({ a: null }) as never), /holds null at \/a/u)
  await assert.rejects(panel.server.subscribe({ ...viewer('v0').info, args: 'bad' }), /holds null at \/open/u)
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  assert.throws(() => panel.view('v1').write('/view/open', null as never), /cannot be written as null/u)
  assert.throws(() => panel.view('v1').write('/view/a', { b: null } as never), /holds null at \/a\/b/u)
  // What a recipe answers is copied, so the worker's own object stays its own to change.
  const mine = { list: [1] }
  model.update(() => mine)
  mine.list.push(2)
  assert.deepEqual(model.read(), { list: [1] })
})

test('a whole write of the view first removes each key that the worker held and the new view lacks', async () => {
  const panel = definePanel({
    id: 'tasks',
    layout,
    view: ({ args }) => (args === 'small' ? { open: 'b' } : { open: 'a', draft: 'typed', banner: 'hi' }),
    actions: quiet,
  })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  const paths = (down: SurfaceDown) => updatesOf(down).map((each) => [each.path, each.value])
  // A whole write from the worker: the reader takes it key by key, so draft and banner go first.
  panel.view('v1').write('/view', { open: 'c', banner: 'hi' })
  await panel.settled()
  assert.deepEqual(paths(one.got.at(-1)!), [
    ['/view/draft', null],
    ['/view', { open: 'c', banner: 'hi' }],
  ])
  // A reopen writes the view whole too.
  await panel.server.reopen('v1', 'small')
  await panel.settled()
  assert.deepEqual(paths(one.got.at(-1)!), [
    ['/view/banner', null],
    ['/view', { open: 'b' }],
  ])
  // Past the cap, the view goes whole, and the key that the worker held and removed is removed on its own.
  const writer = panel.view('v1')
  for (let index = 0; index < 300; index += 1) writer.write(`/view/k${index}`, index)
  writer.remove('/view/open')
  await panel.settled()
  const last = paths(one.got.at(-1)!)
  assert.deepEqual(last[0], ['/view/open', null])
  assert.equal(last.length, 2)
  assert.equal(last[1]![0], '/view')
})

test('a subscribe that is cancelled, doubled or cannot send its snapshot leaves no viewer behind', async () => {
  let finish!: () => void
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: () => new Promise<Model>((resolve) => (finish = () => resolve({ title: 'T', tasks: [] }))),
    actions: quiet,
  })
  const one = viewer('v1')
  const joining = panel.server.subscribe(one.info)
  // A second subscribe with the same id while the first loads is refused.
  await assert.rejects(panel.server.subscribe(viewer('v1').info), /already views panel/u)
  // An unsubscribe during the load cancels the subscribe: nothing is sent, and no viewer is left.
  panel.server.unsubscribe('v1')
  finish()
  await joining
  assert.equal(one.got.length, 0)
  assert.deepEqual(panel.viewers(), [])
  // A viewer whose snapshot throws is not subscribed, and it may subscribe again.
  const broken = viewer('v2')
  broken.info.send = () => {
    throw new Error('the socket closed')
  }
  await assert.rejects(panel.server.subscribe(broken.info), /the socket closed/u)
  assert.deepEqual(panel.viewers(), [])
  const again = viewer('v2')
  await panel.server.subscribe(again.info)
  assert.equal(again.got.length, 2)
})

test('a handler past its deadline is refused, the next action is handled, and a late answer does nothing', async () => {
  vi.useFakeTimers()
  const errors = console.error
  console.error = () => undefined
  try {
    let stuck: { apply(): void; refuse(sentence: string): void } | undefined
    const panel = definePanel({
      id: 'tasks',
      layout,
      actions: {
        ...quiet,
        slow: ({ edit }) => {
          stuck = edit
          return new Promise<void>(() => undefined)
        },
        quick: () => undefined,
      },
    })
    const one = viewer('v1')
    await panel.server.subscribe(one.info)
    void panel.server.receive('v1', up('tasks@ws-1', 'slow', { edit: 1 }), OWNER)
    void panel.server.receive('v1', up('tasks@ws-1', 'quick', { edit: 2 }), OWNER)
    const settled = panel.settled()
    await vi.advanceTimersByTimeAsync(SURFACE_PANEL_LIMITS.handlerDeadlineMs + SURFACE_PANEL_LIMITS.flushIntervalMs)
    await settled
    assert.deepEqual(
      one.got.slice(2).map((down) => [down.appliedEdit, down.refused]),
      [
        [1, 'The extension took too long to do this.'],
        [2, undefined],
      ],
    )
    const before = one.got.length
    stuck!.apply()
    stuck!.refuse('Too late.')
    await vi.advanceTimersByTimeAsync(SURFACE_PANEL_LIMITS.flushIntervalMs * 2)
    assert.equal(one.got.length, before)
  } finally {
    console.error = errors
    vi.useRealTimers()
  }
})

test('a model with a load refuses a write until ready() has loaded it', async () => {
  let loads = 0
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: () => {
      loads += 1
      return { title: 'Loaded', tasks: [] }
    },
    actions: quiet,
  })
  const model = panel.model('ws-1')
  assert.throws(() => model.write('/title', 'Early'), /has not loaded yet\. Await model\(workspaceId\)\.ready\(\)/u)
  assert.throws(() => model.replace({ title: 'Early', tasks: [] }), /has not loaded yet/u)
  assert.throws(() => model.update((draft) => void (draft.title = 'Early')), /has not loaded yet/u)
  assert.throws(() => model.remove('/title'), /has not loaded yet/u)
  await model.ready()
  assert.equal(model.read('/title'), 'Loaded')
  model.write('/title', 'Later')
  // It loads once: a viewer that comes now takes what was written.
  await model.ready()
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  assert.equal(loads, 1)
  assert.equal(
    (one.got[0]!.messages![0] as { createSurface: { dataModel: Model } }).createSurface.dataModel.title,
    'Later',
  )
  // A panel without a load is ready at once.
  const plain = definePanel({ id: 'plain', layout, actions: quiet })
  plain.model('ws-1').write('/title', 'Now')
  await plain.model('ws-1').ready()
})

test('a write checks the value that it writes, not the whole model around it', async () => {
  const panel = definePanel({ id: 'tasks', layout, view: () => ({ draft: '' }), actions: quiet })
  const model = panel.model('ws-1')
  model.replace({ rows: Array.from({ length: 1000 }, (_, index) => ({ index })) })
  const checked = vi.mocked(jsonValue.jsonValueProblem)
  checked.mockClear()
  model.write('/rows/3/index', -3)
  model.write('/title', 'T')
  assert.deepEqual(
    checked.mock.calls.map((call) => call[0]),
    [-3, 'T'],
  )
  await panel.server.subscribe(viewer('v1').info)
  checked.mockClear()
  panel.view('v1').write('/view/draft', 'typed')
  assert.deepEqual(
    checked.mock.calls.map((call) => call[0]),
    ['typed'],
  )
})

test('forget drops the model of a workspace that nobody views, and only then', async () => {
  let loads = 0
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: () => ({ title: `Load ${(loads += 1)}`, tasks: [] }),
    actions: quiet,
  })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  panel.model('ws-1').write('/title', 'Written')
  assert.equal(panel.forget('ws-1'), false, 'a viewer still views it')
  assert.equal(panel.model('ws-1').read('/title'), 'Written')
  panel.server.unsubscribe('v1')
  const kept = panel.model('ws-1')
  assert.equal(panel.forget('ws-1'), true)
  assert.throws(() => kept.write('/title', 'Lost'), /was forgotten\. Take model\(workspaceId\) again/u)
  // The next viewer starts from the load again.
  const two = viewer('v2')
  await panel.server.subscribe(two.info)
  assert.equal(loads, 2)
  assert.equal(panel.model('ws-1').read('/title'), 'Load 2')
  assert.equal(panel.forget('ws-never'), true)
})

test('no envelope holds more than 256 messages, whatever the mix of shared updates and view writes', async () => {
  const keys = (count: number, prefix: string) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`${prefix}${index}`, index]))
  const panel = definePanel({
    id: 'tasks',
    layout,
    actions: quiet,
    view: ({ args }) => (args === 'empty' ? {} : keys(300, 'v')),
  })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  const model = panel.model('ws-1')
  // 256 updates of the shared model go as one update of the whole model.
  model.replace(keys(256, 's'))
  await panel.settled()
  assert.deepEqual(
    updatesOf(one.got.at(-1)!).map((each) => each.path),
    ['/'],
  )
  // 255 shared updates, then a reopen whose view drops the 300 keys that the worker held.
  const before = one.got.length
  model.update((draft) => {
    for (let index = 0; index < 255; index += 1) draft[`s${index}`] = -index - 1
  })
  await panel.server.reopen('v1', 'empty')
  await panel.settled()
  const sent = one.got.slice(before)
  for (const down of sent) assert.ok((down.messages ?? []).length <= SURFACE_PANEL_LIMITS.maxMessages)
  const paths = sent.flatMap((down) => updatesOf(down).map((each) => each.path))
  assert.equal(paths.filter((path) => path.startsWith('/view/')).length, 300)
  assert.equal(paths.filter((path) => /^\/s\d+$/u.test(path)).length, 255)
  assert.equal(paths.at(-1), '/view')
  assert.deepEqual(
    sent.map((down) => (down.messages ?? []).length),
    [256, 256, 44],
  )
})

test('an action whose shape cannot be read is refused with a sentence, and a deep value freezes', async () => {
  let ran = 0
  const panel = definePanel({ id: 'tasks', layout, actions: { ...quiet, 'task.add': () => void (ran += 1) } })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  const good = up('tasks@ws-1', 'task.add')
  const throwing = {
    get action(): never {
      throw new Error('a getter that throws')
    },
  }
  const shapes: unknown[] = [
    { ...good, message: null },
    { ...good, message: { version: '1.0' } },
    { ...good, message: { version: '1.0', action: { name: 7 } } },
    { ...good, message: { version: '1.0', action: { name: 'task.add', context: 'x' } } },
    { ...good, revision: -1 },
    { ...good, revision: 1.5 },
    { ...good, revision: '3' },
    { ...good, message: throwing },
  ]
  const warn = console.warn
  console.warn = () => undefined
  try {
    for (const [index, shape] of shapes.entries())
      await panel.server.receive('v1', { ...(shape as SurfaceUp), edit: index + 1 }, OWNER)
    // A host that hands over no invoker is not trusted either.
    await panel.server.receive('v1', { ...good, edit: 20 }, undefined as never)
    await panel.settled()
  } finally {
    console.warn = warn
  }
  assert.equal(ran, 0)
  const refused = one.got.slice(2).filter((down) => down.refused !== undefined)
  assert.equal(refused.length, shapes.length + 1)
  for (const down of refused) assert.equal(down.refused, 'BuildDog could not read this change.')
  // Freezing walks without recursion, so a value deeper than the stack still freezes.
  let deep: Record<string, unknown> = {}
  const top = deep
  for (let level = 0; level < 200_000; level += 1) deep = (deep.next = {}) as Record<string, unknown>
  deepFreeze(top)
  assert.ok(Object.isFrozen(deep))
})

test('the authoring entry leaves out what only the panel itself uses', () => {
  for (const name of ['surfaceIdOf', 'isSurfaceNode', 'diffModel']) assert.equal(name in authoring, false, name)
  // @ts-expect-error SurfacePatch is the worker's own.
  type Patch = authoring.SurfacePatch
  assert.equal(undefined as Patch | undefined, undefined)
})

test("the panel keeps to the reader's cap on the messages of one envelope", () => {
  assert.equal(SURFACE_PANEL_LIMITS.maxMessages, SURFACE_ENVELOPE_MAX_MESSAGES)
})

test('each action is checked against the invoker that it came with, which its handler is handed', async () => {
  const ran: SurfaceInvoker[] = []
  const panel = definePanel({
    id: 'tasks',
    layout,
    actions: {
      ...quiet,
      'task.add': ({ viewer: who }) => void ran.push(who.invoker),
    },
  })
  const operating: SurfaceInvoker = { clientId: 'phone-1', deviceName: 'android-phone', grants: ['extension:operate'] }
  const looking: SurfaceInvoker = { ...operating, grants: ['extension:read'] }
  const phone = viewer('v1', 'ws-1', operating)
  await panel.server.subscribe(phone.info)
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 1 }), operating)
  await panel.settled()
  assert.deepEqual(ran, [operating])
  // The person took the grant back: the next action, with the invoker that the host reads now, is refused.
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 2 }), looking)
  await panel.settled()
  assert.equal(ran.length, 1)
  assert.equal(phone.got.at(-1)!.refused, 'android-phone may look at this panel but not change it.')
})

test('a viewer that may only look runs a view action, and the shared model refuses every write while it runs', async () => {
  let finish = (): void => undefined
  const handed: unknown[] = []
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    load: () => ({ title: 'Tasks', tasks: [] }),
    actions: quiet,
    viewActions: {
      'tab.show': async ({ context, model, view }) => {
        handed.push(Object.keys(model).sort())
        view.write('/view/tab', context.tab!)
        await new Promise<void>((done) => (finish = done))
      },
    },
  })
  assert.throws(
    () => definePanel({ id: 'tasks', layout, actions: quiet, viewActions: { 'task.add': () => undefined } }),
    /in both actions and viewActions/u,
  )
  const looking: SurfaceInvoker = { clientId: 'phone-1', deviceName: 'android-phone', grants: ['extension:read'] }
  const phone = viewer('v1', 'ws-1', looking)
  await panel.server.subscribe(phone.info)
  const showing = panel.server.receive('v1', up('tasks@ws-1', 'tab.show', { edit: 1 }, { tab: 'done' }), looking)
  await new Promise((done) => setTimeout(done, 0))
  // The handler cannot tell which writes it set off, so the panel refuses every write to that workspace's model.
  assert.deepEqual(handed, [['read', 'revision', 'workspaceId']])
  assert.throws(() => panel.model('ws-1').write('/title', 'Mine'), /a view action runs for a viewer who may only look/u)
  await panel.model('ws-2').ready()
  panel.model('ws-2').write('/title', 'Another workspace is not held')
  finish()
  await showing
  await panel.settled()
  assert.equal(phone.got.at(-1)!.refused, undefined)
  assert.equal(phone.got.at(-1)!.appliedEdit, 1)
  // The two envelopes of the snapshot come first.
  assert.deepEqual(phone.got.slice(2).flatMap(updatesOf), [
    { surfaceId: 'tasks@ws-1', path: '/view/tab', value: 'done' },
  ])
  panel.model('ws-1').write('/title', 'Written once it is done')
  // An action that changes the shared model is still refused to this viewer.
  await panel.server.receive('v1', up('tasks@ws-1', 'task.add', { edit: 2 }), looking)
  await panel.settled()
  assert.equal(phone.got.at(-1)!.refused, 'android-phone may look at this panel but not change it.')
})

test('a shared model is held to its limits, and the snapshot always fits one message', async () => {
  const panel = definePanel({ id: 'tasks', layout, actions: quiet })
  assert.throws(
    () => panel.model('ws-1').write('/blob', 'x'.repeat(SURFACE_PANEL_LIMITS.maxSharedSize)),
    /larger than a panel's data may be/u,
  )
  assert.throws(
    () => panel.model('ws-1').replace({ view: {} } as never),
    /"view" of a panel's data is each viewer's own/u,
  )
  assert.throws(() => panel.model('ws-1').write('/when', new Date() as never), /not a plain object/u)
  // The largest model and view that the limits allow still fit one createSurface message.
  const shared = { blob: 'x'.repeat(SURFACE_PANEL_LIMITS.maxSharedSize - 64) }
  const view = { note: 'y'.repeat(SURFACE_PANEL_LIMITS.maxViewSize - 64) }
  panel.model('ws-1').replace(shared)
  const one = viewer('v1')
  const big = definePanel({ id: 'big', layout, view: () => view, load: () => shared, actions: quiet })
  await big.server.subscribe(one.info)
  const size = measureSurfaceValue(one.got[0]!.messages![0]).size
  assert.ok(size <= SURFACE_MESSAGE_LIMITS.maxSize, `${size} fits`)
})

test('reopening a viewer starts its view again from the new argument, and a new layout replaces what changed', async () => {
  const panel = definePanel({
    id: 'tasks',
    layout,
    view: ({ args }) => (args === undefined ? {} : { open: args as string }),
    actions: quiet,
  })
  const one = viewer('v1')
  await panel.server.subscribe(one.info)
  await panel.server.reopen('v1', 't-9')
  await panel.settled()
  assert.deepEqual(updatesOf(one.got.at(-1)!), [{ surfaceId: 'tasks@ws-1', path: '/view', value: { open: 't-9' } }])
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
  const changed = (one.got.at(-1)!.messages![0] as { updateComponents: { components: Array<{ id: string }> } })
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

test('leave is called once for each viewer that went, after it left the list, and for no other', async () => {
  const left: string[] = []
  let fail = false
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const panel = definePanel<Model>({
      id: 'tasks',
      layout,
      load: () => ({ title: 'Tasks', tasks: [] }),
      actions: quiet,
      leave: async ({ id, workspaceId }) => {
        left.push(`${id} of ${workspaceId}, ${panel.viewers('ws-1').length} left`)
        if (fail) throw new Error('No')
      },
    })
    const [one, two, three] = [viewer('v1'), viewer('v2'), viewer('v3')]
    await panel.server.subscribe(one.info)
    await panel.server.subscribe(two.info)
    panel.server.unsubscribe('v1')
    panel.server.unsubscribe('v1')
    await panel.settled()
    assert.deepEqual(left, ['v1 of ws-1, 1 left'])

    // One that goes while it subscribes, and one whose snapshot could not be sent, were never viewers.
    const joining = panel.server.subscribe({ ...three.info, workspaceId: 'ws-2' })
    panel.server.unsubscribe('v3')
    await joining
    const broken = { ...viewer('v4').info, send: () => assert.fail('gone') }
    await assert.rejects(panel.server.subscribe(broken))
    await panel.settled()
    assert.equal(left.length, 1)

    // One that the panel lets go, since its connection throws, is told of as well; a leave that throws harms no one.
    fail = true
    two.info.send = () => assert.fail('gone')
    panel.setLayout(Text({ text: 'New' }))
    await panel.settled()
    assert.deepEqual(left.slice(1), ['v2 of ws-1, 0 left'])
    assert.equal(two.closed.count, 1)
    assert.ok(errors.mock.calls.some(([line]) => String(line).includes('leave failed')))
  } finally {
    errors.mockRestore()
  }
})

test('a panel is told the agent whose chat it was opened beside, each time that it makes the view and when the viewer leaves', async () => {
  const told: Array<string | undefined> = []
  const panel = definePanel<Model>({
    id: 'tasks',
    layout,
    actions: quiet,
    view: (opening) => {
      told.push(opening.agentId)
      return {}
    },
    leave: ({ agentId }) => void told.push(agentId),
  })
  await panel.server.subscribe({ ...viewer('v1').info, agentId: 'agent-1' })
  await panel.server.reopen('v1', 't-2')
  assert.equal(panel.viewers()[0]!.agentId, 'agent-1')
  panel.server.unsubscribe('v1')
  await panel.settled()
  assert.deepEqual(told, ['agent-1', 'agent-1', 'agent-1'])
  // An app that does not say leaves the key out.
  await panel.server.subscribe(viewer('v2').info)
  assert.equal('agentId' in panel.viewers()[0]!, false)
})
