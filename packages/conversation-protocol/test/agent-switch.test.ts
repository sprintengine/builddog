import assert from 'node:assert/strict'
import { test } from 'vitest'

import { parseConversationClientMessage } from '../src/clientFrames'
import { CONVERSATION_AGENT_SWITCH_CAPABILITY, CONVERSATION_CAPABILITIES } from '../src/handshake'
import { parseConversationClientFrame } from '../src/index'

const setModel = (command: Record<string, unknown>) => ({
  type: 'command',
  commandId: 'cmd-1',
  command: { kind: 'setModel', modelId: 'gpt-5', ...command },
})

test('a change of model may name the agent it is for, which an older desktop drops', () => {
  assert.ok(CONVERSATION_CAPABILITIES.includes(CONVERSATION_AGENT_SWITCH_CAPABILITY))
  assert.deepEqual(parseConversationClientMessage(setModel({ cli: 'codex' })), setModel({ cli: 'codex' }))
  assert.deepEqual(parseConversationClientFrame(setModel({ cli: 'codex' })), setModel({}))
  for (const cli of ['', 7, null, 'x'.repeat(201)])
    assert.equal(parseConversationClientMessage(setModel({ cli })), null)
  assert.equal(parseConversationClientMessage(setModel({ cli: 'codex', modelId: '' })), null)
})
