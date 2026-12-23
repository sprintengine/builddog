// A layout that a worker writes, turned into the flat list of A2UI components
// that a surface sends: ids derived from the structure, text and children,
// templates, actions, and every refusal naming the component that is wrong.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  action,
  bind,
  Board,
  BoardCard,
  Button,
  call,
  Card,
  clear,
  compileLayout,
  definePanel,
  Drawer,
  each,
  Heading,
  Input,
  Lane,
  List,
  ListItem,
  Menu,
  MenuItem,
  Row,
  set,
  Stack,
  SurfaceLayoutError,
  Text,
  toggle,
  type SurfaceNode,
} from '../src/surfaces/index.js'
import { createSurfaceReader, SURFACE_MESSAGE_LIMITS } from '../../surface-reader/src/index.js'
import { SURFACE_MESSAGE_SIZE_LIMITS } from '../src/surfaces/measure.js'

function refused(layout: () => SurfaceNode, message: RegExp, componentId?: string): void {
  assert.throws(
    () => compileLayout(layout()),
    (error: unknown) => {
      assert.ok(error instanceof SurfaceLayoutError, String(error))
      assert.match(error.message, message)
      if (componentId !== undefined) assert.equal(error.componentId, componentId)
      return true
    },
  )
}

test('a layout becomes a flat list, root first, with ids derived from where each component stands', () => {
  const layout = Stack({
    gap: 'md',
    children: [
      Heading({ text: bind('/title') }),
      Row({ id: 'actions', children: [Button({ children: 'Add', onPress: action('task.add') })] }),
    ],
  })
  assert.deepEqual(compileLayout(layout).components, [
    { id: 'root', component: 'Stack', gap: 'md', children: ['root_0', 'actions'] },
    { id: 'root_0', component: 'Heading', text: { '@path': '/title' } },
    { id: 'actions', component: 'Row', children: ['actions_0'] },
    { id: 'actions_0', component: 'Button', onPress: { event: { name: 'task.add' } }, text: 'Add' },
  ])
})

test('the same layout gives the same ids, and an id given stays put when siblings are added before it', () => {
  const make = (extra: boolean) =>
    Stack({
      children: [
        ...(extra ? [Text({ text: 'New' })] : []),
        Card({ id: 'summary', children: [Text({ text: bind('/count') })] }),
      ],
    })
  const ids = (layout: SurfaceNode) => compileLayout(layout).components.map((each) => each.id)
  assert.deepEqual(ids(make(false)), ids(make(false)))
  assert.deepEqual(ids(make(true)).slice(-2), ['summary', 'summary_0'])
  assert.deepEqual(ids(make(false)).slice(-2), ['summary', 'summary_0'])
})

test('a template names its key, and paths inside it are relative to the item', () => {
  const layout = List({
    label: 'Tasks',
    children: each(
      '/tasks',
      'id',
      ListItem({
        title: bind('title'),
        onPress: action('task.open', { context: { id: bind('id') } }),
        children: [
          Menu({
            label: 'Actions for this task',
            children: [Button({ text: 'More' }), MenuItem({ label: 'Done', onSelect: toggle('done') })],
          }),
        ],
      }),
    ),
  })
  const components = compileLayout(layout).components
  assert.deepEqual(components[0], {
    id: 'root',
    component: 'List',
    label: 'Tasks',
    children: { componentId: 'root_item', path: '/tasks', key: 'id' },
  })
  assert.deepEqual(components[1]!.onPress, {
    event: { name: 'task.open', context: { id: { '@path': 'id' } } },
  })
  assert.deepEqual(components.at(-1)!.onSelect, { functionCall: { '@call': 'toggle', args: { path: 'done' } } })
})

test('text given in pieces joins, and a binding or a call stands alone', () => {
  const [text] = compileLayout(Text({ children: ['Hello ', 'there'] })).components
  assert.equal(text!.text, 'Hello there')
  refused(() => Text({ children: ['Open: ', bind('/count')] }), /mixes literal text with a binding/u, 'root')
  const [formatted] = compileLayout(Text({ text: call('formatString', { value: '${/count} open' }) })).components
  assert.deepEqual(formatted!.text, { '@call': 'formatString', args: { value: '${/count} open' } })
})

test('the catalogue refuses, naming the component', () => {
  // A prop the component does not take.
  refused(
    () => Stack({ children: [Button({ text: 'Go', colour: 'red' } as never)] }),
    /Button "root_0": a Button takes no prop "colour"/u,
    'root_0',
  )
  // A value it refuses.
  refused(
    () => Stack({ children: [Button({ text: 'Go', variant: 'loud' as never })] }),
    /variant refuses "loud"; it takes one of "solid", "outline", "ghost"/u,
  )
  // A required prop left out.
  refused(() => Input({} as never), /Input "root": a Input needs label/u)
  // A child it cannot hold.
  refused(() => List({ label: 'L', children: [Text({ text: 'x' })] }), /a List holds ListItem, not Text/u)
  // A slot child outside its parent.
  refused(() => Stack({ children: [ListItem({ title: 'x' })] }), /a ListItem lives only in a List/u)
  // Text where none is held.
  refused(() => Stack({ children: 'words' as never }), /a Stack holds no text/u)
  // A closure for a press.
  refused(() => Button({ text: 'Go', onPress: (() => undefined) as never }), /runs no code in the client/u)
  // An action given where a value goes.
  refused(() => Text({ text: 'x', muted: action('nope') as never }), /muted is a value, not an action/u)
})

test('a function with side effects runs only as a press', () => {
  refused(
    () => Text({ text: call('openUrl', { url: 'https://example.com' }) as never }),
    /calls openUrl, which changes something and so runs only as a press/u,
    'root',
  )
  refused(
    () => Text({ text: 'x', visible: { '@call': 'set', args: { path: '/view/x', value: true } } as never }),
    /calls set, which changes something/u,
  )
  refused(
    () => Button({ text: 'Go', onPress: action('go', { context: { x: call('clear', { path: '/x' }) as never } }) }),
    /context\.x calls clear/u,
  )
  // As a press, each is fine.
  compileLayout(Button({ text: 'Go', onPress: call('openUrl', { url: 'https://example.com' }) }))
  compileLayout(Button({ text: 'Go', onPress: set('/view/open', true) }))
  compileLayout(Button({ text: 'Go', onPress: clear('/view/open') }))
})

test('functions, paths and templates are checked as they are written', () => {
  refused(
    () => Text({ text: call('shout' as never, {} as never) }),
    /calls "shout", which the catalogue does not have/u,
  )
  refused(
    () => Text({ text: call('formatDate', { value: bind('/at') } as never) }),
    /formatDate needs its argument "format"/u,
  )
  refused(
    () =>
      Input({
        label: 'Email',
        checks: [{ condition: call('regex', { value: bind('/e'), pattern: 'a'.repeat(257) }) }],
      }),
    /regex takes a pattern of at most 256 characters/u,
  )
  refused(
    () => Text({ text: bind('title') }),
    /relative to a template's item, and this component is not drawn in a template/u,
  )
  refused(
    () => List({ label: 'L', children: each('/tasks', '', ListItem({ title: 'x' })) }),
    /key is a path relative to each item/u,
  )
  refused(
    () => List({ label: 'L', children: each('/tasks', '@index', ListItem({ title: 'x' })) }),
    /keyed by position/u,
  )
  refused(() => Text({ text: 'x', checks: [] } as never), /a Text takes no checks/u)
  refused(() => Button({ text: 'Go', onPress: action('9 lives') }), /action is named "9 lives"/u)
})

test('the reader takes what a layout becomes, ids included', () => {
  const layout = Stack({
    children: [
      Heading({ text: bind('/title') }),
      Card({ id: 'summary', children: [Text({ text: bind('/count') })] }),
      List({
        label: 'Tasks',
        children: each('/tasks', 'id', ListItem({ title: bind('title'), onPress: action('task.open') })),
      }),
    ],
  })
  const reader = createSurfaceReader({ send: () => undefined })
  const applied = reader.apply([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'tasks',
        catalogId: 'builddog/catalog/10',
        dataModel: { title: 'Tasks', count: 1, tasks: [{ id: 't1', title: 'One' }] },
      },
    },
    { version: '1.0', updateComponents: { surfaceId: 'tasks', components: compileLayout(layout).components } },
  ])
  assert.deepEqual(applied, { ok: true })
  const view = reader.view()
  assert.ok(view.ok && view.tree, JSON.stringify(view))
  assert.match(JSON.stringify(view.tree), /"One"/u)
})

test('a layout reports the actions that it sends, and a panel needs a handler for each', () => {
  const layout = Stack({
    children: [
      Button({ text: 'Add', onPress: action('task.add') }),
      Button({ id: 'again', text: 'Add again', onPress: action('task.add') }),
      Button({ text: 'Open', onPress: set('/view/open', true) }),
    ],
  })
  assert.deepEqual([...compileLayout(layout).events], [['task.add', 'Button "root_0"']])
  assert.throws(
    () => definePanel({ id: 'tasks', layout }),
    /The Button "root_0" of panel "tasks" sends the action "task\.add", which has no handler in actions/u,
  )
  const panel = definePanel({ id: 'tasks', layout, actions: { 'task.add': () => undefined } })
  assert.throws(
    () => panel.setLayout(Button({ text: 'Go', onPress: action('task.go') })),
    /sends the action "task\.go", which has no handler/u,
  )
})

test('a Lane and a BoardCard name their lane and card with laneId and cardId, apart from the component id', () => {
  const layout = Board({
    label: 'Tasks',
    onMove: action('task.move'),
    children: each(
      '/lanes',
      'key',
      Lane({
        laneId: bind('key'),
        title: bind('title'),
        children: each('cards', 'key', BoardCard({ cardId: bind('key'), title: bind('title') })),
      }),
    ),
  })
  const components = compileLayout(layout).components
  assert.deepEqual(
    components.map((each) => [each.id, each.laneId ?? each.cardId]),
    [
      ['root', undefined],
      ['root_item', { '@path': 'key' }],
      ['root_item_item', { '@path': 'key' }],
    ],
  )
  const lane = (props: object) => Board({ label: 'Tasks', children: [Lane(props as never)] })
  refused(() => lane({ title: 'To do' }), /a Lane needs laneId/u)
  // `id` is the component's own id, which says nothing of the lane.
  refused(() => lane({ id: 'todo', title: 'To do' }), /a Lane needs laneId/u)
})

test("an overlay's open is bound under /view, the viewer's own data", () => {
  compileLayout(Drawer({ title: 'Task', open: bind('/view/drawer') }))
  refused(() => Drawer({ title: 'Task', open: bind('/drawer') }), /its open is bound to a path under \/view/u)
  refused(() => Drawer({ title: 'Task', open: true as never }), /its open is bound to a path under \/view/u)
  refused(() => Drawer({ title: 'Task' } as never), /a Drawer needs open/u)
  // Closing writes the open path itself: the worker may hear it, and a client function may not.
  compileLayout(Drawer({ title: 'Task', open: bind('/view/drawer'), onClose: action('task.closed') }))
  refused(
    () => Drawer({ title: 'Task', open: bind('/view/drawer'), onClose: set('/view/drawer', false) }),
    /its onClose is an action\('name'\) for the worker, or left out/u,
  )
  refused(
    () =>
      Menu({
        label: 'More',
        open: bind('/view/menu'),
        onOpenChange: toggle('/view/menu'),
        children: [Button({ text: 'More' })],
      }),
    /its onOpenChange is an action\('name'\) for the worker/u,
  )
})

test('an overlay with a bound open is never drawn for each item of a template', () => {
  refused(
    () =>
      List({
        label: 'Tasks',
        children: each(
          '/tasks',
          'id',
          ListItem({
            title: bind('title'),
            children: [Menu({ label: 'More', open: bind('/view/menu'), children: [MenuItem({ label: 'Done' })] })],
          }),
        ),
      }),
    /a Menu whose open is bound is not drawn for each item of a template. Put one Menu outside the list/u,
    'root_item_0',
  )
  // A menu that keeps its open state in the window may be on every item.
  compileLayout(
    List({
      label: 'Tasks',
      children: each(
        '/tasks',
        'id',
        ListItem({
          title: bind('title'),
          children: [Menu({ label: 'More', children: [MenuItem({ label: 'Done' })] })],
        }),
      ),
    }),
  )
})

test('a binding that passes through __proto__, constructor or prototype is refused', () => {
  refused(() => Text({ text: bind('/task/constructor') }), /passes through __proto__, constructor or prototype/u)
  refused(
    () => List({ label: 'L', children: each('/tasks', 'id', ListItem({ title: bind('__proto__/x') })) }),
    /passes through __proto__/u,
  )
  refused(() => Button({ text: 'Go', onPress: set('/view/prototype', true) }), /passes through __proto__/u)
})

test('ids are unique and the root is root', () => {
  refused(
    () => Stack({ children: [Text({ id: 'a', text: 'x' }), Text({ id: 'a', text: 'y' })] }),
    /its id is also the id of the Text "a"/u,
  )
  refused(() => Stack({ id: 'main' }), /outermost component of a layout is always "root"/u)
  refused(() => Stack({ children: [Text({ id: 'root', text: 'x' })] }), /is not one a component may have/u)
  // The reader takes only an identifier as an id.
  refused(() => Stack({ children: [Text({ id: 'task.title', text: 'x' })] }), /is not one a component may have/u)
})

test('the limits are the reader’s: 5,000 components and the size of one message', () => {
  assert.deepEqual(SURFACE_MESSAGE_SIZE_LIMITS, SURFACE_MESSAGE_LIMITS)
  const many = Array.from({ length: 5001 }, () => Text({ text: 'x' }))
  refused(() => Stack({ children: many }), /a layout holds at most 5000 components/u)
  const long = 'x'.repeat(16 * 1024)
  const heavy = Array.from({ length: 40 }, () => Text({ text: long }))
  refused(() => Stack({ children: heavy }), /measures more than a surface message may/u)
})
