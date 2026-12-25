// @vitest-environment jsdom
// A door that BuildDog draws from what its worker sends (`"ui": "surface"`):
// the pane subscribes to it in no workspace, hands the list at `/nav` to the
// window's store of door lists, which the sidebar draws, and sends what the
// person does with the list to the worker. Here the worker is a real panel
// made with definePanel, reached through a fake of the window's Studio.

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { Button, call, definePanel, Stack, Text } from '../../../../../../packages/extension-sdk/src/surfaces/index'
import { copy } from '../../../../../shared/copy'
import type { SurfaceDown } from '../../../../../../packages/extension-sdk/src/surfaces/envelope'
import { getDoorNav, pressDoorNavCreate, pressDoorNavRow, resetDoorNavs } from '../../../modules/door-nav'
import { SurfaceDoorPane, useSurfaceDoorNav } from './SurfaceDoorPane'
import type { SurfacePanelSession } from '../../../../../../packages/surface-reader/src/session'

const world = vi.hoisted(() => ({
  subscriptions: [] as unknown[],
  heard: [] as Array<{ name: string; context: unknown }>,
  door: null as null | ReturnType<
    typeof import('../../../../../../packages/extension-sdk/src/surfaces/index').definePanel
  >,
}))

const opens = vi.hoisted(() => [] as unknown[])
vi.mock('../../../modules/window-tab-focus', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openWindowChat: async (target: unknown) => (opens.push({ chat: target }), 'layer-1'),
  openWindowFile: async (target: { path: string }) => (opens.push({ file: target }), target.path !== 'gone.ts'),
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

// The window's Studio is looked up by its bridge, for the managed policy.
;(window as unknown as { api?: object }).api ??= {}

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
  world.subscriptions.length = 0
  world.heard.length = 0
  opens.length = 0
  resetDoorNavs()
  vi.restoreAllMocks()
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

test('a door opens a chat or a file in the workspace that its press names, and says so when it cannot', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  world.door = definePanel({
    id: 'tasks',
    layout: Stack({
      children: [
        Button({ text: 'Chat', onPress: call('openChat', { id: 'agent-2', workspaceId: 'ws-1' }) }),
        Button({ text: 'File', onPress: call('openFile', { path: 'src/a.ts', line: 3, workspaceId: 'ws-1' }) }),
        Button({ text: 'Nowhere', onPress: call('openChat', { id: 'agent-2' }) }),
        Button({ text: 'Gone', onPress: call('openFile', { path: 'gone.ts', workspaceId: 'ws-1' }) }),
      ],
    }),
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
  // A press opens something only once its control has stood still (the stationary rule).
  now += 600
  const press = async (text: string) => {
    const button = [...element.querySelectorAll('button')].find((each) => each.textContent === text)!
    act(() => button.click())
    await settle()
  }
  await press('Chat')
  await press('File')
  expect(opens).toEqual([
    { chat: { workspaceId: 'ws-1', agentId: 'agent-2' } },
    { file: { workspaceId: 'ws-1', path: 'src/a.ts', line: 3 } },
  ])
  await press('Nowhere')
  expect(opens).toHaveLength(2)
  expect(element.textContent).toContain(copy.extensions.surfaceDoor.chatNotHere)
  await press('Gone')
  expect(element.textContent).toContain(copy.extensions.surfaceDoor.fileNotHere)
})

test('a press that waited for a reopened door reaches it once, and one after the door closed waits for the next', () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const surfaceId = 'local.tasks:tasks'
  /** A session whose press redraws the door at once, as the reader does when it selects a row. */
  const fakeSession = () => {
    const listeners = new Set<() => void>()
    let ok = false
    const sent: unknown[] = []
    const session = {
      state: () => ({ view: ok ? { ok: true } : null, nav: null }),
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      navigate: (event: string, payload: unknown) => {
        sent.push({ event, payload })
        for (const listener of [...listeners]) listener()
      },
    }
    const draw = () => {
      ok = true
      for (const listener of [...listeners]) listener()
    }
    return { session: session as unknown as SurfacePanelSession, sent, draw }
  }
  function Door({ session }: { session: SurfacePanelSession }) {
    useSurfaceDoorNav(surfaceId, session)
    return null
  }
  const element = document.createElement('div')
  const root = createRoot(element)
  cleanup = () => act(() => root.unmount())

  pressDoorNavRow(surfaceId, 'home')
  const first = fakeSession()
  act(() => root.render(<Door session={first.session} />))
  act(() => first.draw())
  expect(first.sent).toEqual([{ event: 'nav.select', payload: { id: 'home' } }])
  act(() => root.render(<></>))

  pressDoorNavRow(surfaceId, 'work')
  expect(first.sent).toHaveLength(1)
  const next = fakeSession()
  act(() => root.render(<Door session={next.session} />))
  act(() => next.draw())
  expect(next.sent).toEqual([{ event: 'nav.select', payload: { id: 'work' } }])
})

test('a door that opens again chooses the row that the person chose before, and the worker draws it', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  world.door = definePanel({
    id: 'tasks',
    layout: Text({ text: call('formatString', { value: 'Showing ${/view/showing}' }) }),
    load: () => ({
      nav: {
        items: [
          { id: 'today', label: 'Today' },
          { id: 'home', label: 'Home' },
        ],
      },
    }),
    view: () => ({ showing: 'nothing' }),
    viewActions: {
      'nav.select': ({ name, context, view }) => {
        world.heard.push({ name, context })
        view.write('/view/showing', String(context.id))
      },
    },
  }) as never
  const surfaceId = 'local.tasks:tasks'
  const element = document.createElement('div')
  document.body.appendChild(element)
  const root = createRoot(element)
  cleanup = () => {
    act(() => root.unmount())
    element.remove()
  }
  act(() => root.render(<SurfaceDoorPane extensionKey="local.tasks" doorId="tasks" />))
  await settle()
  act(() => pressDoorNavRow(surfaceId, 'home'))
  await settle()
  expect(element.textContent).toContain('Showing home')

  // The person leaves the door and comes back: the door is drawn afresh, with a viewer of its own.
  act(() => root.render(<></>))
  act(() => root.render(<SurfaceDoorPane extensionKey="local.tasks" doorId="tasks" />))
  await settle()
  // The worker sends what changed at most every so often: wait for its next envelope.
  await settle()
  expect(getDoorNav(surfaceId).nav?.selected).toBe('home')
  expect(world.heard.at(-1)).toEqual({ name: 'nav.select', context: { id: 'home' } })
  expect(element.textContent).toContain('Showing home')
})
