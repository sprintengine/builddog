import assert from 'node:assert/strict'
import { readStudioEnv, studioEnvEntry, withoutStudioEnv } from './studio-env'
import { test } from 'vitest'

test('studio-env', () => {
  // Presence decides, not truthiness: an empty value comes back as-is so a
  // caller keeps its own emptiness rule.
  assert.equal(readStudioEnv('BUILDDOG_AGENT_ID', { BUILDDOG_AGENT_ID: 'a1' }), 'a1')
  assert.equal(readStudioEnv('BUILDDOG_AGENT_ID', { BUILDDOG_AGENT_ID: '' }), '')
  assert.equal(readStudioEnv('BUILDDOG_AGENT_ID', {}), undefined)

  assert.deepEqual(studioEnvEntry('BUILDDOG_AGENT_ID', 'a1'), { BUILDDOG_AGENT_ID: 'a1' })
  assert.deepEqual(studioEnvEntry('BUILDDOG_AGENT_ID', ''), { BUILDDOG_AGENT_ID: '' })
  assert.deepEqual(studioEnvEntry('BUILDDOG_AGENT_ID', null), {})
  assert.deepEqual(studioEnvEntry('BUILDDOG_AGENT_ID', undefined), {})

  const env = { PATH: '/bin', BUILDDOG_AGENT_ID: 'a1', BUILDDOG_WORKSPACE_ID: 'w1' }
  assert.deepEqual(withoutStudioEnv(env, ['BUILDDOG_AGENT_ID', 'BUILDDOG_WORKSPACE_ID']), { PATH: '/bin' })
  assert.equal(env.BUILDDOG_AGENT_ID, 'a1', 'the input record is not modified')
})
