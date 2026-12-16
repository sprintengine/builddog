import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  isMeshConversationPane,
  meshConversationSessionId,
  MESH_CONVERSATION_COMPONENT,
  parseMeshConversationSessionId,
} from './tailnet-mesh'

test('a remote conversation pane is read from its layout name', () => {
  assert.equal(isMeshConversationPane(MESH_CONVERSATION_COMPONENT), true)
  assert.equal(isMeshConversationPane('fleet-conversation'), false)
  assert.equal(isMeshConversationPane('terminal'), false)
  assert.equal(isMeshConversationPane(undefined), false)
})

test('a remote terminal pane is a stale tab, not a remote pane', () => {
  // Terminals no longer cross the tailnet, so neither name is recognised: the
  // layout renders such a tab as its unavailable surface and nothing reads it
  // as a pane on another machine.
  for (const component of ['mesh-terminal', 'fleet-terminal']) {
    assert.equal(isMeshConversationPane(component), false)
  }
})

test('a remote conversation session id reads back as the chat and agent it was made from', () => {
  assert.deepEqual(parseMeshConversationSessionId(meshConversationSessionId('rw1', 'agent-1')), {
    workspaceId: 'rw1',
    agentId: 'agent-1',
  })
  // The agent id is the last segment, so a workspace id with a colon reads whole.
  assert.deepEqual(parseMeshConversationSessionId(meshConversationSessionId('ws:1', 'agent-9')), {
    workspaceId: 'ws:1',
    agentId: 'agent-9',
  })
  for (const other of ['', 'conversation:', 'conversation:rw1', 'terminal:rw1:agent-1']) {
    assert.equal(parseMeshConversationSessionId(other), null, other)
  }
})
