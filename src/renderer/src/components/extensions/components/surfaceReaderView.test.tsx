// @vitest-environment jsdom
// A surface drawn by the window's own controls: the reader's tree goes to
// ComponentsView as a panel's tree does, and what the person types and
// presses goes back into the reader. Typing writes the reader's data at once,
// a check enables the button as the data passes it, and the press sends one
// action with the typed value in its context. A board drawn from data moves a
// card in the reader's copy at once, before its fake worker answers.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { createSurfaceReader, type SurfaceActionMessage } from '../../../../../../packages/surface-reader/src/index'
import { createFakeWorker } from '../../../../../../packages/surface-reader/test/fakeWorker'
import { ComponentsView } from './ComponentsView'
import { click, key, typeInto } from './componentsTestKit'

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
  vi.restoreAllMocks()
})

test('a surface is drawn with the window’s controls, and its edits and presses go back into the reader', () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const sent: SurfaceActionMessage[] = []
  const reader = createSurfaceReader({ send: (up) => sent.push(up.message as SurfaceActionMessage) })
  const applied = reader.apply([
    {
      version: '1.0',
      createSurface: {
        surfaceId: 'tasks',
        catalogId: 'builddog/catalog/7',
        dataModel: { draft: '', tasks: [{ id: 'a', title: 'Alpha' }] },
        components: [
          { id: 'root', component: 'Stack', gap: 'sm', children: ['list', 'title', 'add'] },
          { id: 'list', component: 'List', children: { componentId: 'row', path: '/tasks', key: 'id' } },
          { id: 'row', component: 'ListItem', title: { '@path': 'title' } },
          { id: 'title', component: 'Input', label: 'New task', value: { '@path': '/draft' } },
          {
            id: 'add',
            component: 'Button',
            text: 'Add',
            '@checks': [
              { condition: { '@call': 'required', args: { value: { '@path': '/draft' } } }, message: 'Name it' },
            ],
            onPress: { event: { name: 'task.add', context: { title: { '@path': '/draft' } } } },
          },
        ],
      },
    },
  ])
  expect(applied).toEqual({ ok: true })

  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  let revision = 0
  let granted = false
  const render = () => {
    const view = reader.view()
    if (!view.ok) throw new Error(view.error)
    revision += 1
    act(() =>
      root.render(
        <ComponentsView
          tree={view.tree}
          revision={revision}
          dispatch={(callback, args, extra) => {
            // The window's grant goes with the press that it was granted to, and only that one.
            const gesture = granted
            granted = false
            reader.dispatch(callback, args, { ...extra, gesture })
          }}
          grantGesture={(stood) => (granted = stood)}
          openLink={() => {}}
          readImage={async () => null}
          inert={false}
          locale="en"
          run="tasks"
        />,
      ),
    )
  }
  const stop = reader.subscribe(render)
  render()
  cleanup = () => {
    stop()
    act(() => root.unmount())
    host.remove()
  }

  expect(host.textContent).toContain('Alpha')
  const add = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Add')!
  expect(add.disabled).toBe(true)

  typeInto(host.querySelector('input')!, 'Beta')
  expect(reader.read('/draft')).toBe('Beta')
  expect(host.querySelector('input')!.value).toBe('Beta')
  const enabled = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Add')!
  expect(enabled.disabled).toBe(false)

  click(enabled)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.action).toMatchObject({ name: 'task.add', sourceComponentId: 'add', context: { title: 'Beta' } })

  // The worker's answer arrives as a data update, and the list draws it.
  act(() => {
    reader.apply({
      version: '1.0',
      updateDataModel: {
        surfaceId: 'tasks',
        path: '/tasks',
        value: [
          { id: 'a', title: 'Alpha' },
          { id: 'b', title: 'Beta' },
        ],
      },
    })
  })
  expect(host.textContent).toContain('Beta')

  // The worker clears the form by removing the draft, and the box shows empty, not what was typed.
  act(() => {
    reader.apply({ version: '1.0', updateDataModel: { surfaceId: 'tasks', path: '/draft', value: null } })
  })
  expect(reader.read('/draft')).toBeUndefined()
  expect(host.querySelector('input')!.value).toBe('')
})

function drawSprint(refuse: boolean) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const worker = createFakeWorker({
    surface: 'sprint',
    components: [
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
        laneId: { '@path': 'id' },
        title: { '@path': 'title' },
        children: { componentId: 'card', path: 'cards', key: 'id' },
      },
      { id: 'card', component: 'BoardCard', cardId: { '@path': 'id' }, title: { '@path': 'title' }, draggable: true },
    ],
    data: {
      lanes: [
        { id: 'todo', title: 'To do', cards: [{ id: 'a', title: 'Alpha' }] },
        { id: 'doing', title: 'Doing', cards: [] },
      ],
    },
    onAction: (action, model) => {
      if (refuse) return 'Doing is full.'
      const move = action.context.$event as { cardId: string; toLaneId: string; index: number }
      const lanes = model.read('/lanes') as { id: string; cards: { id: string }[] }[]
      const card = lanes.flatMap((lane) => lane.cards).find((each) => each.id === move.cardId)!
      for (const lane of lanes) lane.cards = lane.cards.filter((each) => each.id !== move.cardId)
      lanes.find((lane) => lane.id === move.toLaneId)!.cards.splice(move.index, 0, card)
      model.write('/lanes', lanes)
      return undefined
    },
  })
  const viewer = worker.connect()
  const { reader } = viewer
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  let revision = 0
  const render = () => {
    const view = reader.view()
    if (!view.ok) throw new Error(view.error)
    revision += 1
    act(() =>
      root.render(
        <ComponentsView
          tree={view.tree}
          revision={revision}
          pendingEdits={reader.pendingEdits}
          dispatch={(callback, args, extra) => reader.dispatch(callback, args, extra)}
          grantGesture={() => {}}
          openLink={() => {}}
          readImage={async () => null}
          inert={false}
          locale="en"
          run="sprint"
        />,
      ),
    )
  }
  const stop = reader.subscribe(render)
  render()
  cleanup = () => {
    stop()
    act(() => root.unmount())
    host.remove()
  }
  const cardsIn = (lane: string) =>
    Array.from(host.querySelectorAll(`[data-component-lane="${lane}"] [data-board-card]`), (card) =>
      card.getAttribute('data-board-card'),
    )
  const said = () => host.querySelector('[role="status"]')?.textContent
  return { viewer, reader, host, cardsIn, said }
}

test('a board drawn from data moves a card at once, before the worker answers, and sends one action', () => {
  const { viewer, reader, host, cardsIn, said } = drawSprint(false)
  expect(cardsIn('todo')).toEqual(['a'])

  act(() => host.querySelector<HTMLElement>('[data-board-card="a"]')!.focus())
  key(host.querySelector('[data-board-card="a"]')!, 'ArrowRight', { altKey: true })
  // The worker has not answered: the reader's own tree already has the card in Doing, and it keeps the focus.
  expect(document.activeElement).toBe(host.querySelector('[data-board-card="a"]'))
  expect(viewer.up).toHaveLength(1)
  expect(viewer.up[0]!.edit).toBe(1)
  expect(reader.pendingEdits).toEqual([1])
  expect(reader.read('/lanes/1/cards')).toEqual([{ id: 'a', title: 'Alpha' }])
  expect(cardsIn('doing')).toEqual(['a'])
  expect(cardsIn('todo')).toEqual([])
  expect(said()).toBe('Alpha moved to Doing, 1 of 1')

  act(() => viewer.settle())
  expect(reader.pendingEdits).toEqual([])
  expect(cardsIn('doing')).toEqual(['a'])
  // Where the move said it would be: nothing more is said.
  expect(said()).toBe('Alpha moved to Doing, 1 of 1')
})

test('a keyboard move that the worker refuses says where the card is now, and the card keeps the focus', () => {
  const { viewer, reader, host, cardsIn, said } = drawSprint(true)
  act(() => host.querySelector<HTMLElement>('[data-board-card="a"]')!.focus())
  key(host.querySelector('[data-board-card="a"]')!, 'ArrowRight', { altKey: true })
  expect(cardsIn('doing')).toEqual(['a'])
  expect(said()).toBe('Alpha moved to Doing, 1 of 1')

  act(() => viewer.settle())
  expect(reader.pendingEdits).toEqual([])
  expect(cardsIn('todo')).toEqual(['a'])
  expect(said()).toBe('Alpha is now in To do, 1 of 1')
  expect(document.activeElement).toBe(host.querySelector('[data-board-card="a"]'))
})

test('an item of a menu that the panel holds keeps its gesture, though closing the menu is dispatched first', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const opened: string[] = []
  const reader = createSurfaceReader({ send: () => {}, openUrl: (url) => opened.push(url) })
  expect(
    reader.apply({
      version: '1.0',
      createSurface: {
        surfaceId: 'links',
        catalogId: 'builddog/catalog/7',
        dataModel: { view: {} },
        components: [
          {
            id: 'root',
            component: 'Menu',
            label: 'Links',
            open: { '@path': '/view/menu' },
            children: ['more', 'docs'],
          },
          { id: 'more', component: 'IconButton', icon: 'more', label: 'More' },
          {
            id: 'docs',
            component: 'MenuItem',
            label: 'Open the docs',
            onSelect: { functionCall: { '@call': 'openUrl', args: { url: 'https://example.com/docs' } } },
          },
        ],
      },
    }),
  ).toEqual({ ok: true })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  let revision = 0
  let granted = false
  const render = () => {
    const view = reader.view()
    if (!view.ok) throw new Error(view.error)
    revision += 1
    act(() =>
      root.render(
        <ComponentsView
          tree={view.tree}
          revision={revision}
          dispatch={(callback, args, extra) => {
            const gesture = granted
            granted = false
            reader.dispatch(callback, args, { ...extra, gesture })
          }}
          grantGesture={(stood) => (granted = stood)}
          openLink={() => {}}
          readImage={async () => null}
          inert={false}
          locale="en"
          run="links"
        />,
      ),
    )
  }
  const stop = reader.subscribe(render)
  render()
  cleanup = () => {
    stop()
    act(() => root.unmount())
    host.remove()
  }
  click(host.querySelector('button')!)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(reader.read('/view/menu')).toBe(true)
  now += 600
  const item = [...document.body.querySelectorAll('[role="menuitem"]')].find((each) =>
    each.textContent?.includes('Open the docs'),
  )!
  click(item)
  expect(reader.read('/view/menu')).toBe(false)
  expect(opened).toEqual(['https://example.com/docs'])
})
