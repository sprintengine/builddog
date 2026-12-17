// @vitest-environment jsdom
// A door that BuildDog draws from what its worker sends (`"ui": "surface"`):
// the pane subscribes to it in no workspace, hands the list at `/nav` to the
// window's store of door lists, which the sidebar draws, and sends what the
// person does with the list to the worker. Here the worker is a real panel
// made with definePanel, reached through a fake of the window's Studio.

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { definePanel, Text, call } from '../../../../../../packages/extension-sdk/src/surfaces/index'
import type { SurfaceDown } from '../../../../../../packages/extension-sdk/src/surfaces/envelope'
import { getDoorNav, pressDoorNavCreate, pressDoorNavRow, resetDoorNavs } from '../../../modules/door-nav'
import { SurfaceDoorPane } from './SurfaceDoorPane'

const world = vi.hoisted(() => ({
  subscriptions: [] as unknown[],
  heard: [] as Array<{ name: string; context: unknown }>,
  door: null as null | ReturnType<
    typeof import('../../../../../../packages/extension-sdk/src/surfaces/index').definePanel
  >,
}))

vi.mock('../../../studio/windowStudioClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../studio/windowStudioClient')>()),
  windowStudioClient: async () => ({
    supports: () => true,
    subscribe: (_topic: string, params: { workspaceId: string | null }, on: { onPayload(payload: unknown): void }) => {
      world.subscriptions.push(structuredClone(params))
      void world.door!.server.subscribe({
        id: 'viewer-1',
        workspaceId: params.workspaceId,
        invoker: { clientId: 'owner', grants: [] },
        send: (down: SurfaceDown) => on.onPayload({ type: 'down', viewer: 'viewer-1', down }),
        close: () => undefined,
      })
      return () => world.door!.server.unsubscribe('viewer-1')
    },
    request: async (method: string, params: { viewer: string; up: never }) => {
      if (method === 'surfaces.act')
        await world.door!.server.receive(params.viewer, params.up, { clientId: 'owner', grants: [] })
      return {}
    },
  }),
}))

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
  world.subscriptions.length = 0
  world.heard.length = 0
  resetDoorNavs()
})

const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 120)))

test('a surface door hands its list to the sidebar, and the list reaches the worker', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  world.door = definePanel({
    id: 'tasks',
    layout: Text({ text: call('formatString', { value: 'Showing ${/view/nav/selected}' }) }),
    load: () => ({ nav: { items: [{ id: 'today', label: 'Today' }], create: { label: 'New list' } } }),
    actions: {
      'nav.create': ({ name, context, model }) => {
        world.heard.push({ name, context })
        model.write('/nav/items/1', { id: 'home', label: 'Home' })
      },
    },
    viewActions: {
      'nav.select': ({ name, context }) => void world.heard.push({ name, context }),
    },
  }) as never
  const element = document.createElement('div')
  document.body.appendChild(element)
  const root = createRoot(element)
  cleanup = () => {
    act(() => root.unmount())
    element.remove()
  }
  act(() => root.render(<SurfaceDoorPane extensionKey="local.tasks" doorId="tasks" />))
  await settle()

  expect(world.subscriptions).toMatchObject([{ extensionId: 'local.tasks', panelId: 'tasks', workspaceId: null }])
  const surfaceId = 'local.tasks:tasks'
  expect(getDoorNav(surfaceId).nav?.items.map((item) => item.label)).toEqual(['Today'])

  act(() => pressDoorNavRow(surfaceId, 'today'))
  await settle()
  expect(world.heard).toEqual([{ name: 'nav.select', context: { id: 'today' } }])
  expect(element.textContent).toContain('Showing today')

  act(() => pressDoorNavCreate(surfaceId))
  await settle()
  expect(world.heard.at(-1)).toEqual({ name: 'nav.create', context: {} })
  expect(getDoorNav(surfaceId).nav?.items.map((item) => item.label)).toEqual(['Today', 'Home'])
  expect(getDoorNav(surfaceId).nav?.selected).toBe('today')
})
