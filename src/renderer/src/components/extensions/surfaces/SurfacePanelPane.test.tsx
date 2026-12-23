// @vitest-environment jsdom
// A surface panel's pane tab keeps what it was opened with. Taking the
// argument hands it over once, so a session that the pane makes again while
// the tab shows subscribes with the same argument, and with the newest one
// after the panel was opened again.

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { offerPanelOpenArgs } from '../../../modules/extension-panel-args'
import type { InternalRendererHost } from '../../../modules/renderer-host'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { SurfacePanelPane } from './SurfacePanelPane'

const subscriptions = vi.hoisted(() => [] as unknown[])

vi.mock('../../panels/agentChat/paneChat', () => ({
  usePaneChat: () => ({ environment: null, chatId: 'ws' }),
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

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
  subscriptions.length = 0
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
          host={host as InternalRendererHost}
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
