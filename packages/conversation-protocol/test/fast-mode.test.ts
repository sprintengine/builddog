import assert from 'node:assert/strict'
import { test } from 'vitest'

import { parseConversationClientMessage } from '../src/clientFrames'
import { CONVERSATION_COMMAND_KINDS } from '../src/commands'
import { CONVERSATION_CAPABILITIES, CONVERSATION_FAST_MODE_CAPABILITY } from '../src/handshake'
import { parseConversationWireModels } from '../src/index'

const command = (body: Record<string, unknown>) =>
  parseConversationClientMessage({ type: 'command', commandId: 'one', command: { kind: 'setFastMode', ...body } })

test('the capability and the command are the contract’s own', () => {
  assert.ok((CONVERSATION_CAPABILITIES as readonly string[]).includes(CONVERSATION_FAST_MODE_CAPABILITY))
  assert.ok(CONVERSATION_COMMAND_KINDS.includes('setFastMode'))
  assert.deepEqual(command({ on: true }), {
    type: 'command',
    commandId: 'one',
    command: { kind: 'setFastMode', on: true },
  })
  assert.equal(command({ on: 'yes' }), null)
  assert.equal(command({}), null)
})

test('a model says that it has a faster speed, and one that says anything else has none', () => {
  const models = parseConversationWireModels({
    cli: 'codex',
    cliLabel: 'Codex',
    liveModelSwitch: true,
    options: [{ id: 'quick', label: 'Quick', fastMode: true }, { id: 'plain' }, { id: 'odd', fastMode: 'yes' }],
    defaultModel: { fastMode: true },
  })
  assert.deepEqual(models?.options, [{ id: 'quick', label: 'Quick', fastMode: true }, { id: 'plain' }, { id: 'odd' }])
  assert.deepEqual(models?.defaultModel, { fastMode: true })
})
