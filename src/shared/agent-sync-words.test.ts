import { expect, test } from 'vitest'

import type { AgentSyncItemState } from '../../packages/studio-protocol/src/agent-sync'
import { agentSyncRowLine } from './agent-sync-words'

const version = { id: 'b'.repeat(32), checksum: 'a'.repeat(64), lineage: [], aliases: [], at: 1 }

function waiting(kind: 'source' | 'conflict'): AgentSyncItemState {
  return {
    item: 'setup:claude-code',
    runtime: 'claude-code',
    folder: '~/.builddog/agents/claude',
    version,
    holds: null,
    peers: [{ machineName: 'build-box', same: false, newer: false, waiting: kind }],
  }
}

test('a setup that waits on the person asks for a choice on a desktop, and on the phone says where to make it', () => {
  expect(agentSyncRowLine(waiting('source'), true)).toBe('Different here and on build-box. Choose which one to keep.')
  expect(agentSyncRowLine(waiting('conflict'), true, 'desk-b')).toBe(
    'Changed on desk-b and on build-box. Choose which one to keep.',
  )
  // The phone has no buttons to answer with.
  expect(agentSyncRowLine(waiting('source'), true, 'desk-b', true)).toBe(
    'Different on desk-b and on build-box. Choose which one to keep on either desktop.',
  )
  expect(agentSyncRowLine(waiting('conflict'), true, 'desk-b', true)).toBe(
    'Changed on desk-b and on build-box. Choose which one to keep on either desktop.',
  )
})
