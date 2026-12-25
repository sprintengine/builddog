// @vitest-environment jsdom
// A surface panel's pane tab keeps what it was opened with. Taking the
// argument hands it over once, so a session that the pane makes again while
// the tab shows subscribes with the same argument, and with the newest one
// after the panel was opened again.

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { Button, call, definePanel, Stack } from '../../../../../../packages/extension-sdk/src/surfaces/index'
import type { SurfaceDown } from '../../../../../../packages/extension-sdk/src/surfaces/envelope'
import { offerPanelOpenArgs } from '../../../modules/extension-panel-args'
import type { RendererHost } from '../../../modules/renderer-host'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { SurfacePanelPane } from './SurfacePanelPane'

const subscriptions = vi.hoisted(() => [] as unknown[])

const world = vi.hoisted(() => ({
  chat: { environment: null, chatId: 'ws' } as { environment: { route: string; name: string } | null; chatId: string },
  door: null as null | ReturnType<
    typeof import('../../../../../../packages/extension-sdk/src/surfaces/index').definePanel
  >,
  reached: [] as unknown[],
  delivered: [] as unknown[],
}))
vi.mock('../../panels/agentChat/paneChat', () => ({ usePaneChat: () => world.chat }))
vi.mock('../../../modules/window-tab-focus', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  focusWindowChat: (target: unknown) => (world.reached.push({ held: target }), 'layer-held'),
  openWindowChat: async (target: unknown) => (world.reached.push({ here: target }), 'layer-here'),
  openWindowChatOn: async (target: unknown) => (world.reached.push({ there: target }), 'layer-there'),
}))
vi.mock('../../panels/agentChat/chatDelivery', () => ({
  showInChat: async (reach: () => unknown, id: string, item?: string) => {
    world.delivered.push({ layer: await reach(), id, item })
    return true
  },
  quoteInChat: async (reach: () => unknown, id: string, text: string) => {
    world.delivered.push({ layer: await reach(), id, text })
    return true
  },
}))
// A paired machine's Studio, with the panel's worker on it.
vi.mock('../../../studio/environmentStudio', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  holdEnvironmentStudio: () => ({
    release: () => undefined,
    client: Promise.resolve({
      supports: () => true,
      subscribe: (
        _topic: string,
        params: { workspaceId: string | null },
        on: { onPayload(payload: unknown): void },
      ) => {
        subscriptions.push(structuredClone(params))
        void world.door!.server.subscribe({
          id: 'viewer-1',
          workspaceId: params.workspaceId,
          invoker: { clientId: 'owner', grants: [] },
          send: (down: SurfaceDown) => on.onPayload({ type: 'down', viewer: 'viewer-1', down }),
          close: () => undefined,
        })
        return () => world.door!.server.unsubscribe('viewer-1')
      },
      request: async () => ({}),
    }),
  }),
}))
vi.mock('../../../studio/windowStudioClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../studio/windowStudioClient')>()),
  windowStudioClient: async () => ({
    supports: () => true,
    subscribe: (_topic: string, params: unknown) => {
      subscriptions.push(structuredClone(params))
      return () => undefined
    },
    request: async () => ({}),
  }),
}))

// The window's Studio is looked up by its bridge, for the managed policy.
;(window as unknown as { api?: object }).api ??= {}

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
  subscriptions.length = 0
  world.chat = { environment: null, chatId: 'ws' }
  world.reached.length = 0
  world.delivered.length = 0
  vi.restoreAllMocks()
})

const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 20)))

test('a session that the pane makes again subscribes with the args that the tab was opened with', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  offerPanelOpenArgs('tab-1', { card: 'a' })
  const element = document.createElement('div')
  document.body.appendChild(element)
  const root = createRoot(element)
  const draw = (host: object) =>
    act(() =>
      root.render(
        <SurfacePanelPane
          extensionKey="local.tasks"
          panelId="tasks"
          workspaceId="ws"
          paneTabId="tab-1"
          host={host as RendererHost}
        />,
      ),
    )
  cleanup = () => {
    act(() => root.unmount())
    element.remove()
  }
  draw({})
  await settle()
  expect(subscriptions).toMatchObject([{ args: { card: 'a' } }])

  // The window's host for the extension changed: the pane makes its session again, with the same args.
  draw({})
  await settle()
  expect(subscriptions).toHaveLength(2)
  expect(subscriptions[1]).toMatchObject({ args: { card: 'a' } })

  // Opened again while it shows, then made again: the newest args.
  act(() => offerPanelOpenArgs('tab-1', { card: 'b' }))
  draw({})
  await settle()
  expect(subscriptions.at(-1)).toMatchObject({ args: { card: 'b' } })
})

test('beside a paired machine’s chat, a press reaches that chat’s own view, and another chat over there by its route', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  world.chat = { environment: { route: 'tailnet:desk-b', name: 'build-box' }, chatId: 'chat-there' }
  world.door = definePanel({
    id: 'tasks',
    layout: Stack({
      children: [
        Button({ text: 'Step', onPress: call('openChat', { id: 'agent-1', item: 'toolu_1' }) }),
        Button({ text: 'Quote', onPress: call('quoteInChat', { id: 'agent-1', text: 'Words' }) }),
        Button({
          text: 'Other',
          onPress: call('openChat', { id: 'agent-2', workspaceId: 'chat-other', item: 'toolu_2' }),
        }),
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
  act(() => root.render(<SurfacePanelPane extensionKey="local.tasks" panelId="tasks" workspaceId="layer-9" />))
  await act(async () => await new Promise((resolve) => setTimeout(resolve, 150)))
  expect(subscriptions).toMatchObject([{ workspaceId: 'chat-there' }])
  for (const text of ['Step', 'Quote', 'Other']) {
    now += 1200
    act(() => [...element.querySelectorAll('button')].find((each) => each.textContent === text)!.click())
    await settle()
  }
  expect(world.reached).toEqual([
    { held: { workspaceId: 'layer-9', agentId: 'agent-1' } },
    { held: { workspaceId: 'layer-9', agentId: 'agent-1' } },
    { there: { route: 'tailnet:desk-b', workspaceId: 'chat-other', agentId: 'agent-2' } },
  ])
  expect(world.delivered).toEqual([
    { layer: 'layer-held', id: 'agent-1', item: 'toolu_1' },
    { layer: 'layer-held', id: 'agent-1', text: 'Words' },
    { layer: 'layer-there', id: 'agent-2', item: 'toolu_2' },
  ])
  // The same panel is still there: no press made its session again.
  expect(subscriptions).toHaveLength(1)
})

test('the panel is told the agent whose chat was in front, and going to another chat does not open it afresh', async () => {
  const front = (agentId: string) =>
    act(() => useWorkspaceStore.setState({ focusedAgentByWorkspaceId: { ws: agentId, other: 'agent-9' } }))
  front('agent-1')
  const element = document.createElement('div')
  const root = createRoot(element)
  cleanup = () => act(() => root.unmount())
  act(() => root.render(<SurfacePanelPane extensionKey="local.tasks" panelId="tasks" workspaceId="ws" />))
  await settle()
  front('agent-2')
  await settle()
  expect(subscriptions).toEqual([
    { extensionId: 'local.tasks', panelId: 'tasks', workspaceId: 'ws', agentId: 'agent-1' },
  ])
})
