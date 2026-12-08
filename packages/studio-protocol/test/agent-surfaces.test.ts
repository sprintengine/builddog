import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  STUDIO_AGENT_SURFACES_METHODS,
  STUDIO_AGENT_SURFACES_TOPICS,
  isStudioAgentSurfaceId,
} from '../src/agent-surfaces'
import { STUDIO_AGENT_SURFACES_CAPABILITY, STUDIO_CAPABILITIES } from '../src/handshake'
import {
  STUDIO_METHODS,
  STUDIO_TOPICS,
  authorizeStudioTopic,
  studioGrantAllows,
  parseStudioMethodParams,
  parseStudioTopicParams,
} from '../src/methods'

const key = { workspaceRoot: '/Users/dev/acme', workspaceId: 'ws-1', agentId: 'agent-1' }
const up = { surface: 'deploy', edit: 1, revision: 0, message: { version: 'v1.0', action: { name: 'go' } } }

test('a surface is followed with conversation:read, behind its own capability, and a press needs conversation:operate', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_AGENT_SURFACES_CAPABILITY))
  const act = STUDIO_AGENT_SURFACES_METHODS['agentSurfaces.act']
  assert.equal(STUDIO_METHODS['agentSurfaces.act'], act)
  assert.equal(act.capability, STUDIO_AGENT_SURFACES_CAPABILITY)
  assert.equal(act.scope, 'conversation:operate')
  assert.equal(act.mutation, true)
  const topic = STUDIO_AGENT_SURFACES_TOPICS['agentSurfaces.surface']
  assert.equal(STUDIO_TOPICS['agentSurfaces.surface'], topic)
  assert.equal(topic.push, true)
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['conversation:read'] }, 'agentSurfaces.surface').ok, true)
  assert.equal(authorizeStudioTopic({ owner: false, scopes: ['extensions:read'] }, 'agentSurfaces.surface').ok, false)
  assert.equal(studioGrantAllows({ owner: false, scopes: ['conversation:read'] }, 'agentSurfaces.act'), false)
  assert.equal(studioGrantAllows({ owner: false, scopes: ['conversation:operate'] }, 'agentSurfaces.act'), true)
})

test('a subscription names the chat and the id that its agent gave the surface', () => {
  assert.deepEqual(parseStudioTopicParams('agentSurfaces.surface', { key, surfaceId: 'deploy-plan', extra: 1 }), {
    ok: true,
    params: { key, surfaceId: 'deploy-plan' },
  })
  assert.equal(parseStudioTopicParams('agentSurfaces.surface', { key, surfaceId: '' }).ok, false)
  assert.equal(parseStudioTopicParams('agentSurfaces.surface', { surfaceId: 'a' }).ok, false)
  assert.equal(isStudioAgentSurfaceId('a.b_c-1'), true)
  assert.equal(isStudioAgentSurfaceId('-a'), false)
  assert.equal(isStudioAgentSurfaceId('a b'), false)
  assert.equal(isStudioAgentSurfaceId('a'.repeat(65)), false)
})

test('a press carries its viewer, its envelope and a command id, held to the size of a panel action', () => {
  const parsed = parseStudioMethodParams('agentSurfaces.act', { viewer: 'v1', up, commandId: 'c1' })
  assert.equal(parsed.ok, true)
  assert.equal(parseStudioMethodParams('agentSurfaces.act', { viewer: 'v1', up }).ok, false)
  const large = parseStudioMethodParams('agentSurfaces.act', {
    viewer: 'v1',
    commandId: 'c1',
    up: { ...up, message: { action: { name: 'go', context: { text: 'x'.repeat(70 * 1024) } } } },
  })
  assert.equal(large.ok, false)
})
