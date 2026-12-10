import { expect, test } from 'vitest'

import { unownedChatContainers } from './containers'

const container = (chat: { workspaceId: string | null } | undefined, working = false) => ({
  container: { ...(chat ? { chat } : {}) },
  working,
})

test('the chat containers that no chat owns: owner unset, never one that a chat owns, nor one being made', () => {
  const unowned = container({ workspaceId: null })
  const owned = container({ workspaceId: 'chat-1' })
  const beingMade = container({ workspaceId: null }, true)
  const byHand = container(undefined)
  const sshMachine = { working: false }
  expect(unownedChatContainers([unowned, owned, beingMade, byHand, sshMachine])).toEqual([unowned])
  expect(unownedChatContainers([owned])).toEqual([])
})
