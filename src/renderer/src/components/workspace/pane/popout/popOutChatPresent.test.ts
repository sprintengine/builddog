// @vitest-environment jsdom
import { expect, test } from 'vitest'

const { popOutChatPresent } = await import('./PanePopOutWindow')

// A pop-out window closes once its chat is gone. A chat held by its address
// alone (another machine's) keeps no record here: its view is what says it is.

const view = (key: string) => ({
  key,
  chatId: 'far-chat',
  route: 'ssh:box1',
  environmentId: 'env-box1-0000000000000001',
  layoutModel: { global: {}, layout: { type: 'row', children: [] } },
  layoutEditedAt: 0,
})

test("another machine's chat held by its address is present while a window holds its view", () => {
  const key = 'env-box1-0000000000000001:far-chat'
  const state = { workspaces: [], chatViews: [view(key)], workspaceWindows: [{ id: 'primary', chats: [key] }] } as never
  expect(popOutChatPresent(state, key)).toBe(true)
  expect(popOutChatPresent({ workspaces: [], chatViews: [], workspaceWindows: [] } as never, key)).toBe(false)
  expect(
    popOutChatPresent({ workspaces: [{ id: 'own-1' }], chatViews: [], workspaceWindows: [] } as never, 'own-1'),
  ).toBe(true)
})
