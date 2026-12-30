import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chatsWorkingIn, type WorkingChatsDeps } from './working-chats'

// Which chats a branch switch or a pull would move files under.

const records: Record<string, { name: string; folderPath: string; agents: Record<string, never> }> = {
  here: { name: 'Fix the build', folderPath: '/Users/dev/app/packages/web', agents: {} },
  idle: { name: 'Idle', folderPath: '/Users/dev/app', agents: {} },
  worktree: { name: 'Elsewhere', folderPath: '/Users/dev/app-worktree', agents: {} },
  terminal: { name: ' ', folderPath: '/Users/dev/app', agents: {} },
}

function deps(over: Partial<WorkingChatsDeps> = {}): WorkingChatsDeps {
  const session = (workspaceId: string, status: string) => ({
    sessionId: workspaceId,
    workspaceId,
    agentId: 'a',
    status,
  })
  return {
    sessions: () =>
      [
        session('here', 'active'),
        session('here', 'awaiting_approval'),
        session('idle', 'ready'),
        session('worktree', 'active'),
      ] as never,
    sessionFolder: () => null,
    terminals: () =>
      [
        { kind: 'agent', workspaceId: 'terminal', processAlive: true, agentState: { phase: 'tool_use' } },
        { kind: 'agent', workspaceId: 'idle', processAlive: true, agentState: { phase: 'idle' } },
      ] as never,
    record: (id) => records[id],
    resolveCheckout: async (folder) =>
      ({ gitRoot: folder.startsWith('/Users/dev/app/') ? '/Users/dev/app' : folder }) as never,
    ...over,
  }
}

test('names each chat at work in the checkout once, and none that is idle or in another worktree', async () => {
  assert.deepEqual(await chatsWorkingIn('/Users/dev/app/', deps()), [
    { workspaceId: 'here', name: 'Fix the build' },
    { workspaceId: 'terminal', name: 'Untitled chat' },
  ])
})

test('a folder that git cannot place is left out, not an error', async () => {
  const failing = deps({ resolveCheckout: async () => Promise.reject(new Error('no git')) })
  assert.deepEqual(await chatsWorkingIn('/Users/dev/app', failing), [])
})

test('a chat is named for each checkout it works in, whichever of its agents was read last', async () => {
  const working = [
    { sessionId: 'parent', workspaceId: 'here', agentId: 'a', status: 'active' },
    { sessionId: 'sub-agent', workspaceId: 'here', agentId: 'b', status: 'active' },
  ]
  const folders: Record<string, string> = { parent: '/Users/dev/app', 'sub-agent': '/Users/dev/app-worktree' }
  for (const sessions of [working, [...working].reverse()]) {
    const both = deps({
      sessions: () => sessions as never,
      sessionFolder: (sessionId) => folders[sessionId] ?? null,
      terminals: () => [],
    })
    for (const checkout of ['/Users/dev/app', '/Users/dev/app-worktree'])
      assert.deepEqual(await chatsWorkingIn(checkout, both), [{ workspaceId: 'here', name: 'Fix the build' }])
  }
})
