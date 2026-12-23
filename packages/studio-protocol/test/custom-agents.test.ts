import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  customAgentCli,
  customAgentIdFor,
  customAgentNameFromId,
  customAgentProviderId,
  customAgentVariableAllowed,
  isCustomAgentCli,
} from '../src/custom-agents'

test('an id is made from the name, the same each time, and clear of the ones in use', () => {
  assert.equal(customAgentIdFor('My Tool'), 'acp-my-tool')
  assert.equal(customAgentIdFor('Café  Ünit!'), 'acp-cafe-unit')
  assert.equal(customAgentIdFor('My Tool', ['acp-my-tool', 'acp-my-tool-2']), 'acp-my-tool-3')
  // A provider's id ends in "-agent", so an agent's own never does.
  assert.equal(customAgentIdFor('Goose Agent'), 'acp-goose')
  assert.equal(customAgentIdFor('Agent'), 'acp-custom')
  assert.equal(customAgentIdFor('数字'), 'acp-custom')
  for (const name of ['My Tool', 'Goose Agent agent', 'x'.repeat(39) + ' agent', '数字', '--a--'])
    assert.ok(isCustomAgentCli(customAgentIdFor(name)), name)
})

test('an id and its chat provider say what they are, and nothing else is taken for one', () => {
  assert.equal(customAgentProviderId('acp-my-tool'), 'acp-my-tool-agent')
  assert.equal(customAgentCli('acp-my-tool-agent'), 'acp-my-tool')
  assert.equal(customAgentNameFromId('acp-my-tool'), 'My tool')
  for (const cli of ['codex', 'acp', 'acp-', 'acp-A', 'acp-my-tool-agent', '../acp-x', 'acp-x/y', '', null])
    assert.equal(isCustomAgentCli(cli), false, String(cli))
  for (const provider of ['claude-agent', 'acp-my-tool', 'acp-agent', null])
    assert.equal(customAgentCli(provider), null, String(provider))
})

test('a variable that decides which code runs cannot be set', () => {
  for (const name of ['TOKEN', '_x', 'LDAP_URL']) assert.ok(customAgentVariableAllowed(name), name)
  for (const name of [
    'PATH',
    'Path',
    'NODE_OPTIONS',
    'LD_PRELOAD',
    'DYLD_INSERT_LIBRARIES',
    'BUILDDOG_HOME',
    'A B',
    '1X',
    '',
  ])
    assert.equal(customAgentVariableAllowed(name), false, name)
})
