import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chatPermissionRefusals } from './agentChat/chatPermissions'

test('a chat offers every preset its CLI and machine can run', () => {
  assert.equal(chatPermissionRefusals({ cli: 'claude-code', allowed: undefined, permissionModes: true }), undefined)
})

test('Cursor cannot be held to Manual, and the row says why', () => {
  assert.deepEqual(
    chatPermissionRefusals({ cli: 'cursor', allowed: ['none', 'auto', 'bypass'], permissionModes: true }),
    {
      manual: 'Cursor edits files without asking, so it can’t ask before every change.',
    },
  )
})

// The new-chat picker dims the same rows: both read conversationPermissionPresetRefusals.
test('Antigravity is not offered Manual or Auto, and each row says why', () => {
  assert.deepEqual(chatPermissionRefusals({ cli: 'antigravity', allowed: ['none', 'bypass'], permissionModes: true }), {
    manual: 'BuildDog can’t confirm yet that Antigravity asks before every change in a chat.',
    auto: "BuildDog can’t confirm yet which of Antigravity's own modes matches Auto in a chat.",
  })
})

test('a preset the provider does not list is dimmed', () => {
  assert.deepEqual(chatPermissionRefusals({ cli: 'grok', allowed: ['none', 'bypass'], permissionModes: true }), {
    manual: 'This agent can’t use these permissions.',
    auto: 'This agent can’t use these permissions.',
  })
})

test('a paired machine that reads Manual and Auto as No flag is not offered either', () => {
  assert.deepEqual(
    chatPermissionRefusals({ cli: 'codex', allowed: undefined, permissionModes: false, machineName: 'mac-mini' }),
    {
      manual: 'mac-mini needs a newer version of BuildDog for this.',
      auto: 'mac-mini needs a newer version of BuildDog for this.',
    },
  )
})
