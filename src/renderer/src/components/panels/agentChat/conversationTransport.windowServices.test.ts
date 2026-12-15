import { expect, test, vi } from 'vitest'

// A chat on this computer reaches its Studio through the window's services,
// which hand each call on to the Studio client's own. A call that is not handed
// on is missing from every chat on this computer, while a chat on a paired
// machine still has it. The sign-in with no terminal went missing that way, so
// the chats here signed in through a terminal, to the wrong config folder.

const windowProviders = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>)

vi.mock('./windowChat', () => ({
  windowChatServices: () => ({ providers: windowProviders }),
  windowStudioImplementation: () => ({ parts: {}, services: { providers: windowProviders } }),
}))

import { createStudioChatServices } from './studioChat'
import { localConversationTransport } from './conversationTransport'

test("a chat on this computer offers every provider call that the Studio client's services have", () => {
  const studio = createStudioChatServices({} as Parameters<typeof createStudioChatServices>[0])
  const here = localConversationTransport.services.providers
  const missing = Object.keys(studio.providers).filter((call) => !(call in here))
  expect(missing).toEqual([])
})

test("the sign-in with no terminal goes to the Studio client's own call, with the chat that it names", async () => {
  const started = { ok: true, id: 's1', url: 'https://example.com/sign-in' }
  windowProviders.signInStart = vi.fn(async () => started)
  const input = { providerId: 'claude-code', workspaceId: 'w1', agentId: 'a1' }
  await expect(localConversationTransport.services.providers.signInStart!(input)).resolves.toBe(started)
  expect(windowProviders.signInStart).toHaveBeenCalledWith(input)
})
