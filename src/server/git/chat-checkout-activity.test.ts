import { expect, test } from 'vitest'

import { createCheckoutSummaryShare } from '../../main/workspace-change-summary'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { createListedChangeCounts } from '../core/listed-change-counts'
import { followChatCheckoutActivity } from './chat-checkout-activity'

function harness(folder: string | null = '/Users/dev/app/packages/web') {
  const noted: string[] = []
  const dropped: string[] = []
  let listener: (event: ConversationEvent) => void = () => undefined
  followChatCheckoutActivity({
    onEvent: (heard) => (listener = heard),
    folderOf: () => folder,
    dropCounts: (path) => dropped.push(path),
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
  return { noted, dropped, say }
}

test('a turn that worked in its checkout, and a revert there, are noted on the checkout that holds the folder', async () => {
  const { noted, say } = harness()
  await say('turn_completed', { checkpointTurnSeq: 4, checkpointAvailable: true })
  await say('turn_failed', { checkpointTurnSeq: 9, checkpointAvailable: false })
  await say('session_updated', { revertedAfterSeq: 4, undo: false })
  expect(noted).toEqual(['/Users/dev/app', '/Users/dev/app', '/Users/dev/app'])
})

test('a turn that only read, and everything else a chat says, notes nothing', async () => {
  const { noted, dropped, say } = harness()
  await say('turn_completed', { durationMs: 3 })
  await say('turn_completed')
  await say('session_updated', { title: 'x' })
  await say('tool_output', { checkpointTurnSeq: 4 })
  expect(noted).toEqual([])
  expect(dropped).toEqual([])
})

test('a chat with no folder, no repository or no git notes nothing and does not throw', async () => {
  for (const folder of [null, '/Users/dev/notes', '/Users/dev/broken']) {
    const { noted, say } = harness(folder)
    await say('turn_completed', { checkpointTurnSeq: 4 })
    expect(noted).toEqual([])
  }
})

test('the list that a short turn’s end brings reads the counts of its own folder again, and of no other', async () => {
  // Five chats of one repository, each in a worktree of its own.
  const folders = [1, 2, 3, 4, 5].map((n) => `/Users/dev/app-${n}`)
  const changed = new Map<string, number>()
  const reads: string[] = []
  const share = createCheckoutSummaryShare(async (path) => {
    reads.push(path)
    const updated = changed.get(path) ?? 0
    const files = { added: 0, updated, removed: 0 }
    return { branch: 'main', additions: 0, deletions: 0, changedFiles: updated, scope: 'worktree', files }
  })
  const counts = createListedChangeCounts({ ...share, resolve: async () => ({ branch: 'main' }) })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  let shown: unknown[] = []
  const list = async () => {
    shown = await Promise.all(folders.map(async (path) => (await counts.known(path))?.files?.updated))
    counts.readBehind()
  }
  counts.onMoved(() => void list())
  let say: (event: ConversationEvent) => void = () => undefined
  followChatCheckoutActivity({
    onEvent: (heard) => (say = heard),
    folderOf: () => folders[1]!,
    dropCounts: share.invalidate,
    // The watch is held while no window is in front, so it says nothing here.
    resolveCheckout: async () => null,
    noteActivity: () => undefined,
  })

  // The turn's start brings a list, which reads every folder before the agent has edited a file.
  await list()
  await settle()
  expect(shown).toEqual([0, 0, 0, 0, 0])
  expect(reads).toHaveLength(5)

  changed.set(folders[1]!, 3)
  say({ type: 'turn_completed', payload: { checkpointTurnSeq: 4 } } as never)
  counts.listMoved()
  await list()
  await settle()
  expect(shown).toEqual([0, 3, 0, 0, 0])
  expect(reads.slice(5)).toEqual([folders[1]])
})
