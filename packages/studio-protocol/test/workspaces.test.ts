import assert from 'node:assert/strict'
import { test } from 'vitest'

import { parseStudioMethodParams } from '../src/methods'

const refusal = (parsed: { ok: boolean; code?: string }) => (parsed.ok ? null : parsed.code)

test('workspaces.extensions keeps a chat id, so the Studio reads where that chat runs', () => {
  assert.deepEqual(
    parseStudioMethodParams('workspaces.extensions', { workspaceId: 'ws-1', cli: ' codex ', agentId: 'agent-1' }),
    { ok: true, params: { workspaceId: 'ws-1', cli: 'codex', agentId: 'agent-1' } },
  )
  assert.deepEqual(parseStudioMethodParams('workspaces.extensions', { workspaceId: 'ws-1' }), {
    ok: true,
    params: { workspaceId: 'ws-1' },
  })
  assert.equal(
    refusal(parseStudioMethodParams('workspaces.extensions', { workspaceId: 'ws-1', agentId: '' })),
    'invalid_params',
  )
  assert.equal(
    refusal(parseStudioMethodParams('workspaces.extensions', { workspaceId: 'ws-1', agentId: 7 })),
    'invalid_params',
  )
})

test('a member the method does not define is dropped, which is how a Studio from before agentId answers for the folder', () => {
  assert.deepEqual(parseStudioMethodParams('workspaces.extensions', { workspaceId: 'ws-1', later: 'x' }), {
    ok: true,
    params: { workspaceId: 'ws-1' },
  })
})
