// A door that BuildDog draws from what its worker sends (`"ui": "surface"`),
// with its list in the sidebar: the worker keeps the list in the door's model
// at `/nav`, a press on a row selects it in the viewer at once and reaches the
// worker as `nav.select`, and the worker draws the door again for that row.
// Driven through the headless viewer, which runs BuildDog's own reader and the
// same check of the list that the window and the phone make.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  action,
  bind,
  Button,
  call,
  definePanel,
  each,
  Link,
  List,
  ListItem,
  Stack,
  Text,
} from '../src/surfaces/index.js'
import { createFakeMainHost, openSurface } from '../src/testing.js'

type Task = { id: string; title: string; url: string }
type Tasks = {
  nav: {
    items: Array<{ id: string; label: string; section?: string; menu?: Array<{ id: string; label: string }> }>
    create: { label: string }
  }
  lists: Record<string, Task[]>
}

const MANIFEST = {
  id: 'tasks',
  permissions: [],
  contributes: { doors: [{ id: 'tasks', title: 'My tasks', ui: 'surface', sidebar: true }] },
}

const layout = Stack({
  gap: 'md',
  children: [
    Text({ text: call('formatString', { value: 'Showing ${/view/showing}' }) }),
    List({
      label: 'Tasks',
      children: each(
        '/view/tasks',
        'id',
        ListItem({ title: bind('title'), onPress: action('task.open', { context: { id: bind('id') } }) }),
      ),
    }),
    Link({ text: 'Read the guide', href: 'https://example.com/guide' }),
  ],
})

function tasksDoor() {
  const selections: string[] = []
  const door = definePanel<Tasks>({
    id: 'tasks',
    layout,
    load: () => ({
      nav: {
        items: [
          { id: 'today', label: 'Today' },
          { id: 'home', label: 'Home', section: 'Lists', menu: [{ id: 'clear', label: 'Clear' }] },
        ],
        create: { label: 'New list' },
      },
      lists: {
        today: [{ id: 't1', title: 'Write the notes', url: 'https://example.com/t1' }],
        home: [{ id: 't2', title: 'Water the plants', url: 'https://example.com/t2' }],
      },
    }),
    view: () => ({ showing: 'nothing', tasks: [] }),
    actions: {
      'task.open': () => undefined,
      'nav.create': ({ model }) => {
        model.update((draft) => {
          draft.nav.items.push({ id: 'new', label: 'Untitled', section: 'Lists' })
          draft.lists.new = []
        })
      },
      'nav.menu': ({ context, model, edit }) => {
        if (context.action !== 'clear') return edit.refuse('That is not on the menu.')
        model.write(`/lists/${String(context.id)}`, [])
      },
    },
    viewActions: {
      // Each viewer sees the tasks of the row that it chose.
      'nav.select': ({ context, model, view }) => {
        const id = String(context.id)
        selections.push(id)
        view.write('/view/showing', id)
        view.write('/view/tasks', (model.read(`/lists/${id}`) ?? []) as Task[])
      },
    },
  })
  return { door, selections }
}

test('a surface door lists its rows in the sidebar, and a press on one reaches the worker', async () => {
  const fake = createFakeMainHost({ manifest: MANIFEST } as never)
  const { door, selections } = tasksDoor()
  fake.host.registerPanels([door])
  const one = await openSurface(fake, { panelId: 'tasks' })
  const two = await openSurface(fake, { panelId: 'tasks' })

  assert.deepEqual(
    one.nav()?.items.map((item) => item.label),
    ['Today', 'Home'],
  )
  assert.equal(one.nav()?.create?.label, 'New list')
  assert.equal(one.nav()?.selected, null)

  await one.selectNavRow('home')
  assert.deepEqual(selections, ['home'])
  assert.equal(one.nav()?.selected, 'home')
  assert.equal(one.read('/view/nav/selected'), 'home')
  assert.ok(one.find({ type: 'ListItem', label: 'Water the plants' }))
  assert.ok(one.find({ text: 'Showing home' }))
  await two.settled()
  assert.equal(two.nav()?.selected, null, 'the other viewer chose nothing')

  // A row that the worker adds shows in every viewer's list.
  await two.pressNavCreate()
  await one.settled()
  assert.deepEqual(
    one.nav()?.items.map((item) => item.id),
    ['today', 'home', 'new'],
  )

  await one.chooseNavMenu('home', 'clear')
  await one.selectNavRow('home')
  assert.equal(one.find({ type: 'ListItem', label: 'Water the plants' }), null)

  // A link in the door opens after the person's press, as in a panel.
  await one.press({ text: 'Read the guide' })
  assert.deepEqual(one.openedUrls, ['https://example.com/guide'])

  for (const view of [one, two]) assert.deepEqual(view.errors, [])
  await assert.rejects(one.selectNavRow('nowhere'), /no row "nowhere"/)
  await one.close()
  await two.close()
})

test('a door opens in no workspace, and a viewer that may only look can still choose a row', async () => {
  const fake = createFakeMainHost({ manifest: MANIFEST } as never)
  const { door } = tasksDoor()
  fake.host.registerPanels([door])
  const laptop = await openSurface(fake, {
    panelId: 'tasks',
    invoker: { clientId: 'laptop-1', deviceName: 'Laptop', grants: ['extension:read'] },
  })
  assert.deepEqual(
    door.viewers().map((viewer) => viewer.workspaceId),
    [null],
  )
  await laptop.selectNavRow('today')
  assert.ok(laptop.find({ type: 'ListItem', label: 'Write the notes' }))
  await laptop.pressNavCreate()
  assert.deepEqual(
    laptop.refusals.map((each) => each.sentence),
    ['Laptop may look at this panel but not change it.'],
  )
  await laptop.close()
})

test('a door that does not handle nav.select still selects the row, and a list that is not one is an error', async () => {
  const fake = createFakeMainHost({ manifest: MANIFEST } as never)
  const door = definePanel({
    id: 'tasks',
    layout: Text({ text: call('formatString', { value: 'Row ${/view/nav/selected}' }) }),
    load: () => ({ nav: { items: [{ id: 'a', label: 'A' }], selected: 'a' } }),
  })
  fake.host.registerPanels([door])
  const view = await openSurface(fake, { panelId: 'tasks' })
  assert.equal(view.nav()?.selected, 'a', "the list's own selected stands until the viewer chooses")
  await view.selectNavRow('a')
  assert.deepEqual(view.refusals, [])
  assert.ok(view.find({ text: 'Row a' }))

  door.model(null).write('/nav', { items: [{ id: 'a' }] })
  await view.settled()
  assert.equal(view.nav(), null)
  assert.match(view.errors.join('\n'), /\/nav: items\[0\]\.label/)
  await view.close()
})

test('a surface door registers only where extension.json declares it as one', () => {
  const fake = createFakeMainHost({
    manifest: { id: 'tasks', permissions: [], contributes: { doors: [{ id: 'tasks', title: 'My tasks' }] } },
  } as never)
  assert.throws(() => fake.host.registerPanels([tasksDoor().door]), /not declared in extension\.json as a surface/)
})

test('a press in a door opens a chat or a file in the workspace that it names', async () => {
  const fake = createFakeMainHost({ manifest: MANIFEST } as never)
  const door = definePanel({
    id: 'tasks',
    layout: Stack({
      children: [
        Button({ text: 'Chat', onPress: call('openChat', { id: 'agent-2', workspaceId: 'ws-1' }) }),
        Button({ text: 'File', onPress: call('openFile', { path: 'src/a.ts', line: 3, workspaceId: 'ws-1' }) }),
      ],
    }),
  })
  fake.host.registerPanels([door])
  const view = await openSurface(fake, { panelId: 'tasks' })
  await view.press({ text: 'Chat' })
  await view.press({ text: 'File' })
  assert.deepEqual(view.openedChats, [{ id: 'agent-2', workspaceId: 'ws-1' }])
  assert.deepEqual(view.openedFiles, [{ path: 'src/a.ts', line: 3, workspaceId: 'ws-1' }])
  assert.deepEqual(view.errors, [])
  await view.close()
})

test('a press opens a chat at an item and puts a quote in a chat, and a quote that is too long is an error', async () => {
  const fake = createFakeMainHost({ manifest: MANIFEST } as never)
  const door = definePanel({
    id: 'tasks',
    layout: Stack({
      children: [
        Button({ text: 'Show', onPress: call('openChat', { id: 'agent-2', workspaceId: 'ws-1', item: 'toolu_1' }) }),
        Button({
          text: 'Quote',
          onPress: call('quoteInChat', { id: 'agent-2', workspaceId: 'ws-1', text: 'Three files changed.' }),
        }),
        Button({
          text: 'Long',
          onPress: call('quoteInChat', { id: 'agent-2', workspaceId: 'ws-1', text: 'x'.repeat(8001) }),
        }),
      ],
    }),
  })
  fake.host.registerPanels([door])
  const view = await openSurface(fake, { panelId: 'tasks' })
  await view.press({ text: 'Show' })
  await view.press({ text: 'Quote' })
  assert.deepEqual(view.openedChats, [{ id: 'agent-2', workspaceId: 'ws-1', item: 'toolu_1' }])
  assert.deepEqual(view.chatQuotes, [{ id: 'agent-2', workspaceId: 'ws-1', text: 'Three files changed.' }])
  assert.deepEqual(view.errors, [])
  await view.press({ text: 'Long' })
  assert.equal(view.chatQuotes.length, 1)
  assert.match(view.errors.join(), /at most 8000 characters/)
  await view.close()
})
