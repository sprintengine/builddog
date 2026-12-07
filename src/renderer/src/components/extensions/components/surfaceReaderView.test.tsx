// @vitest-environment jsdom
// A surface drawn by the window's own controls: the reader's tree goes to
// ComponentsView as a panel's tree does, and what the person types and
// presses goes back into the reader. Typing writes the reader's data at once,
// a check enables the button as the data passes it, and the press sends one
// action with the typed value in its context.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { createSurfaceReader, type SurfaceActionMessage } from '../../../../../../packages/surface-reader/src/index'
import { ComponentsView } from './ComponentsView'
import { click, typeInto } from './componentsTestKit'

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
})

test('a surface is drawn with the window’s controls, and its edits and presses go back into the reader', () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const sent: SurfaceActionMessage[] = []
  const reader = createSurfaceReader({ onAction: (message) => sent.push(message) })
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
})
