import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  STUDIO_AGENT_SECRETS_CAPABILITY,
  STUDIO_CAPABILITIES,
  STUDIO_SURFACE_SECRETS_CAPABILITY,
} from '../src/handshake'
import {
  authorizeStudioTopic,
  parseStudioMethodParams,
  parseStudioTopicParams,
  studioGrantAllows,
  STUDIO_METHODS,
} from '../src/methods'

const VALUE = 'made-up-value-93471'
const key = { workspaceRoot: '/Users/dev/acme', workspaceId: 'ws-1', agentId: 'agent-1' }

test('an ask is seen with conversation:read and answered with conversation:operate, behind its own capability', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_AGENT_SECRETS_CAPABILITY))
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['conversation:read'] }, 'agentSecrets.asks').ok, true)
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['extensions:read'] }, 'agentSecrets.asks').ok, false)
  assert.deepEqual(parseStudioTopicParams('agentSecrets.asks', { key, extra: 1 }), { ok: true, params: { key } })
  for (const method of ['agentSecrets.save', 'agentSecrets.dismiss'] as const) {
    assert.equal(STUDIO_METHODS[method].capability, STUDIO_AGENT_SECRETS_CAPABILITY)
    assert.equal(STUDIO_METHODS[method].mutation, true)
    assert.equal(studioGrantAllows({ owner: false, scopes: ['conversation:read'] }, method), false)
    assert.equal(studioGrantAllows({ owner: false, scopes: ['conversation:operate'] }, method), true)
  }
})

test('a panel’s secret is saved with extensions:operate, behind its own capability', () => {
  assert.equal(STUDIO_METHODS['surfaces.saveSecret'].capability, STUDIO_SURFACE_SECRETS_CAPABILITY)
  assert.equal(studioGrantAllows({ owner: false, scopes: ['extensions:read'] }, 'surfaces.saveSecret'), false)
  assert.equal(studioGrantAllows({ owner: false, scopes: ['extensions:operate'] }, 'surfaces.saveSecret'), true)
})

test('a refusal never quotes what was typed', () => {
  const save = { key, name: 'shop', values: { value: VALUE }, commandId: 'c1' }
  assert.deepEqual(parseStudioMethodParams('agentSecrets.save', save), { ok: true, params: save })
  const secret = { name: 'shop', sites: ['https://api.example.com'], value: VALUE }
  const panel = { viewer: 'v1', secret, commandId: 'c1' }
  assert.deepEqual(parseStudioMethodParams('surfaces.saveSecret', panel), { ok: true, params: panel })
  for (const [method, params] of [
    ['agentSecrets.save', { ...save, values: VALUE }],
    ['agentSecrets.save', { ...save, values: { [`${VALUE}/`]: 'x' } }],
    ['agentSecrets.save', { ...save, values: { value: VALUE.repeat(2000) } }],
    ['agentSecrets.save', { ...save, values: {} }],
    ['agentSecrets.save', { ...save, name: '../x' }],
    ['surfaces.saveSecret', { ...panel, secret: VALUE }],
    ['surfaces.saveSecret', { ...panel, secret: { ...secret, sites: [] } }],
    ['surfaces.saveSecret', { ...panel, secret: { ...secret, value: VALUE.repeat(2000) } }],
  ] as const) {
    const refused = parseStudioMethodParams(method, params)
    assert.equal(refused.ok, false)
    assert.equal(JSON.stringify(refused).includes('93471'), false)
  }
})
