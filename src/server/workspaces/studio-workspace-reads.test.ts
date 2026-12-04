import assert from 'node:assert/strict'
import { test } from 'vitest'

import { defaultAgent } from '../../shared/agent-state'
import type { WorkspaceSyncSnapshot } from '../../shared/workspace-sync'
import { createStudioWorkspaceReads } from './studio-workspace-reads'

// A project with two chats: one that runs in a worktree of its own (an
// automation run's), and one that runs in the project's folder.
function readsOver() {
  const folder = '/Users/dev/projects/app'
  const worktree = '/Users/dev/projects/.worktrees/app/feature'
  const inWorktree = {
    ...defaultAgent('agent-worktree'),
    execution: { mode: 'worktree' as const, worktreeId: 'wt-1', cwd: worktree },
  }
  const inFolder = defaultAgent('agent-folder')
  const snapshot = {
    sequence: 1,
    state: {
      workspaces: [
        {
          id: 'ws-1',
          name: 'app',
          folderPath: folder,
          agents: { 'agent-worktree': inWorktree, 'agent-folder': inFolder },
        },
      ],
    },
  } as unknown as WorkspaceSyncSnapshot
  const asked: string[] = []
  const reads = createStudioWorkspaceReads({
    snapshot: () => snapshot,
    readExtensions: async (where) => {
      asked.push(where)
      return { skills: [], servers: [] }
    },
  })
  return { reads, asked, folder, worktree }
}

test('a chat in its own worktree reads its skills and servers in that worktree, where its CLI reports them', async () => {
  const { reads, asked, worktree } = readsOver()
  const answer = await reads.extensions('ws-1', 'claude-code', { ownOnly: true, agentId: 'agent-worktree' })
  assert.equal(answer.ok, true)
  assert.deepEqual(asked, [worktree])
})

test('a chat in the folder, no chat, or a chat the project does not hold reads the folder', async () => {
  const { reads, asked, folder } = readsOver()
  await reads.extensions('ws-1', 'claude-code', { ownOnly: true, agentId: 'agent-folder' })
  await reads.extensions('ws-1', 'claude-code', { ownOnly: true })
  await reads.extensions('ws-1', 'claude-code', { ownOnly: true, agentId: 'agent-gone' })
  // A name an object has from its prototype is no chat.
  await reads.extensions('ws-1', 'claude-code', { ownOnly: true, agentId: 'constructor' })
  assert.deepEqual(asked, [folder, folder, folder, folder])
})
