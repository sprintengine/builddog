import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { Workspace } from '../../../../../shared/workspace'
import { localChatMoveUnavailable } from './contextMenus'

// Which chats of this computer's Move to project is off for, as the move
// itself refuses them (conversation-move.ts): a chat in a worktree, or one
// that runs on an SSH machine or in a WSL distribution.

const chat = (fields: Partial<Workspace> = {}) =>
  ({ id: 'w1', name: 'Alpha', mode: 'standard', folderPath: '/Users/dev/acme', ...fields }) as Workspace

test('a chat in its project’s folder can move', () => {
  assert.equal(localChatMoveUnavailable(chat()), null)
})

test('a chat in a worktree, or with an agent in one, stays where it is', () => {
  const inTree = chat({ worktree: { sourcePath: '/Users/dev/acme', branch: 'agent/x' } } as Partial<Workspace>)
  assert.equal(localChatMoveUnavailable(inTree)?.hint, 'In a worktree')
  const agentInTree = chat({
    agents: { a1: { execution: { mode: 'worktree', cwd: '/Users/dev/acme-tree' } } },
  } as unknown as Partial<Workspace>)
  assert.equal(localChatMoveUnavailable(agentInTree)?.hint, 'In a worktree')
})

test('a chat on an SSH machine or in a WSL distribution stays there', () => {
  assert.ok(localChatMoveUnavailable(chat({ hostId: 'wsl:Ubuntu' } as Partial<Workspace>)))
  assert.ok(localChatMoveUnavailable(chat({ folderPath: 'ssh://build-box/home/dev/acme' })))
  assert.equal(localChatMoveUnavailable(chat({ hostId: 'local' } as Partial<Workspace>)), null)
})
