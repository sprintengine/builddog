import { expect, test } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { followChatCheckoutActivity } from './chat-checkout-activity'

function harness(folder: string | null = '/Users/dev/app/packages/web') {
  const noted: string[] = []
  let listener: (event: ConversationEvent) => void = () => undefined
  followChatCheckoutActivity({
    onEvent: (heard) => (listener = heard),
    folderOf: () => folder,
    resolveCheckout: async (path) => {
      if (path.includes('broken')) throw new Error('git is missing')
      return path.startsWith('/Users/dev/app')
        ? { gitRoot: '/Users/dev/app', repoRoot: '/Users/dev/app', branch: 'main', isLinkedWorktree: false }
        : { gitRoot: null, repoRoot: null, branch: null, isLinkedWorktree: false }
    },
    noteActivity: (gitRoot) => noted.push(gitRoot),
  })
  const say = async (type: ConversationEvent['type'], payload?: Record<string, unknown>): Promise<void> => {
    listener({
      id: 'event',
      sessionId: 'session',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'claude',
      modelId: 'model',
      type,
      createdAt: 0,
      ...(payload ? { payload } : {}),
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { noted, say }
}

test('a turn that worked in its checkout, and a revert there, are noted on the checkout that holds the folder', async () => {
  const { noted, say } = harness()
  await say('turn_completed', { checkpointTurnSeq: 4, checkpointAvailable: true })
  await say('turn_failed', { checkpointTurnSeq: 9, checkpointAvailable: false })
  await say('session_updated', { revertedAfterSeq: 4, undo: false })
  expect(noted).toEqual(['/Users/dev/app', '/Users/dev/app', '/Users/dev/app'])
})

test('a turn that only read, and everything else a chat says, notes nothing', async () => {
  const { noted, say } = harness()
  await say('turn_completed', { durationMs: 3 })
  await say('turn_completed')
  await say('session_updated', { title: 'x' })
  await say('tool_output', { checkpointTurnSeq: 4 })
  expect(noted).toEqual([])
})

test('a chat with no folder, no repository or no git notes nothing and does not throw', async () => {
  for (const folder of [null, '/Users/dev/notes', '/Users/dev/broken']) {
    const { noted, say } = harness(folder)
    await say('turn_completed', { checkpointTurnSeq: 4 })
    expect(noted).toEqual([])
  }
})
