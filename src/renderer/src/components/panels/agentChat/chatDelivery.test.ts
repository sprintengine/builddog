// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import { quoteInChat } from './chatDelivery'
import { registerMountedChatView } from './mountedChatViews'
import { openLinkedSubagent, putSubagentViews, readSubagentViews } from './subagentViewStack'

const uncovered = vi.hoisted(() => [] as string[])
vi.mock('../../workspace/pane/projectSide', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  uncoverProjectChat: (workspaceId: string) => void uncovered.push(workspaceId),
}))

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  putSubagentViews('w', 'lead', [])
  uncovered.length = 0
})

function mounted(agentId: string, takes: boolean | 'no-box' = true): string[] {
  const quotes: string[] = []
  unmounts.push(
    registerMountedChatView({
      workspaceId: 'w',
      agentId,
      isFocused: () => false,
      toggleModelPicker: () => undefined,
      insertExtensionQuote: (text) => (quotes.push(text), takes),
    }),
  )
  return quotes
}

const openThread = () => {
  openLinkedSubagent('w', ['lead'], 'thread')
  return 'w'
}

test('a quote for a sub-agent goes to its box, and the sub-agent stays open', async () => {
  const quotes = mounted('thread')
  expect(await quoteInChat(openThread, 'thread', 'Look here')).toBe(true)
  expect(quotes).toEqual(['Look here'])
  expect(readSubagentViews('w', 'lead')).toEqual([{ kind: 'chat', agentId: 'thread' }])
  expect(uncovered).toEqual([])
})

test('a quote for the chat takes away the sub-agent that covers it', async () => {
  mounted('lead')
  openThread()
  expect(await quoteInChat(() => 'w', 'lead', 'Look here')).toBe(true)
  expect(readSubagentViews('w', 'lead')).toEqual([])
  expect(uncovered).toEqual(['w'])
})

test('a sub-agent that takes no message is not said to hold the quote', async () => {
  mounted('thread', 'no-box')
  expect(await quoteInChat(openThread, 'thread', 'Look here')).toBe(false)
})
