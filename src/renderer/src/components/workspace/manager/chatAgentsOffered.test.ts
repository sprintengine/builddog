import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chatAgentsOfferedIn } from './chatAgentsOffered'

test("a chat's own + offers a chat agent in a standard chat here, never in one whose terminals run in WSL", () => {
  assert.equal(chatAgentsOfferedIn(null), true)
  assert.equal(chatAgentsOfferedIn({ mode: 'standard' }), true)
  assert.equal(chatAgentsOfferedIn({ mode: 'standard', hostId: 'local' }), true)
  assert.equal(chatAgentsOfferedIn({ mode: 'standard', hostId: 'wsl:Ubuntu' }), false)
  assert.equal(chatAgentsOfferedIn({ mode: 'automations-host' as never }), false)
})
