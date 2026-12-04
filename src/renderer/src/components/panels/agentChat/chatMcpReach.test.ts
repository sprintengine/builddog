import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chatMcpReachOf, lendChatMcpReach } from './chatMcpReach'

test('the newest view of a chat answers, and the one before it answers again when it leaves', () => {
  const first = lendChatMcpReach('w1', { workspaceRoot: '/Users/dev/a', cli: 'claude' })
  const second = lendChatMcpReach('w1', { workspaceRoot: '/Users/dev/a', cli: 'codex' })
  assert.equal(chatMcpReachOf('w1')?.cli, 'codex')
  second()
  assert.equal(chatMcpReachOf('w1')?.cli, 'claude')
  second()
  assert.equal(chatMcpReachOf('w1')?.cli, 'claude', 'taking back twice takes nothing else')
  first()
  assert.equal(chatMcpReachOf('w1'), null)
  assert.equal(chatMcpReachOf(null), null)
})
