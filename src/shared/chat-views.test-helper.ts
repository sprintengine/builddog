import type { ChatView, ChatViewAddressing, ChatViewKey } from './chat-views'

// Addressing for tests that make a registry: this Studio's environment id, and
// the ids routes answered as (none unless a test says so).

/** The environment id tests give the Studio under test. */
export const TEST_OWN_ENVIRONMENT_ID = 'env-test-own-000000000001'

export function testChatViewAddressing(known: Record<string, string> = {}): ChatViewAddressing {
  return {
    ownEnvironmentId: () => TEST_OWN_ENVIRONMENT_ID,
    environmentOfRoute: (route) => known[route] ?? null,
  }
}

/** The view key of this Studio's own chat `chatId`. */
export function ownChatKey(chatId: string): ChatViewKey {
  return `${TEST_OWN_ENVIRONMENT_ID}:${chatId}`
}

/** This Studio's own chat `chatId` as a window arranges it, with an empty layout unless given one. */
export function ownChatView(chatId: string, layoutModel?: ChatView['layoutModel']): ChatView {
  return {
    key: ownChatKey(chatId),
    chatId,
    route: null,
    environmentId: TEST_OWN_ENVIRONMENT_ID,
    layoutModel: layoutModel ?? { global: {}, borders: [], layout: { type: 'row', children: [] } },
    layoutEditedAt: 1,
  }
}
