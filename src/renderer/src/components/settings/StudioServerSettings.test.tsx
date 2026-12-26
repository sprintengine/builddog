// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({ chats: [] as unknown[] }))
vi.mock('../../hooks/conversationSessionsStore', () => ({ useConversationSessions: () => fixtures.chats }))
vi.mock('../../hooks/useTerminalSessions', () => ({ useTerminalSessions: () => [] }))
vi.mock('../../store/workspaceStore', () => ({
  useWorkspaceStore: { getState: () => ({ workspaces: [{ id: 'w1', name: 'Fix the login banner' }] }) },
}))

const { ConfirmDialogProvider } = await import('../ui')
const { StudioServerSettings } = await import('./StudioServerSettings')

let root: Root
const restarts = vi.fn(async () => {})

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  restarts.mockClear()
  Object.assign(window, {
    api: {
      platform: 'darwin',
      studioServerStatus: async () => ({ phase: 'running', pid: 1, restarts: 0 }),
      onStudioServerStatus: () => () => undefined,
      studioServerInfo: async () => null,
      studioServerRestart: restarts,
    },
  })
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
})

const show = () =>
  act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <StudioServerSettings />
      </ConfirmDialogProvider>,
    ),
  )
const press = async (label: string, within: ParentNode = document) => {
  const button = [...within.querySelectorAll('button')].find((each) => each.textContent === label)
  await act(async () => button!.click())
}
const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]')

test('with nothing working it restarts at once', async () => {
  fixtures.chats = []
  await show()
  await press('Restart server')
  expect(dialog()).toBeNull()
  expect(restarts).toHaveBeenCalledTimes(1)
})

test('with a chat working it asks first, naming the chat', async () => {
  fixtures.chats = [{ workspaceId: 'w1', status: 'running', phase: 'running' }]
  await show()
  await press('Restart server')
  expect(dialog()?.textContent).toContain('“Fix the login banner” is still working')
  expect(restarts).not.toHaveBeenCalled()
  await press('Cancel', dialog()!)
  expect(restarts).not.toHaveBeenCalled()

  await press('Restart server')
  await press('Restart server', dialog()!)
  expect(restarts).toHaveBeenCalledTimes(1)
})
