import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_AGENT_SETUP_METHODS } from '../src/agent-setup'
import { STUDIO_METHOD_ACCESS, STUDIO_TOPICS, parseStudioMethodParams } from '../src/methods'

// What a Studio's agents are set up with, as a Studio reads the params: what
// is kept, what is dropped, and what is refused before a domain is asked.

const ok = <T>(parsed: { ok: boolean; params?: T }) => (parsed.ok ? parsed.params : undefined)
const refused = (parsed: { ok: boolean }) => parsed.ok === false

test('a knowledge folder is a workspace (or none) and a path inside it', () => {
  assert.deepEqual(
    ok(
      parseStudioMethodParams('knowledge.resolveRoot', {
        workspaceFolder: '/Users/dev/app',
        relativeRoot: 'docs',
        x: 1,
      }),
    ),
    {
      workspaceFolder: '/Users/dev/app',
      relativeRoot: 'docs',
    },
  )
  assert.deepEqual(ok(parseStudioMethodParams('knowledge.resolveRoot', { workspaceFolder: null })), {
    workspaceFolder: null,
    relativeRoot: null,
  })
  assert.ok(refused(parseStudioMethodParams('knowledge.resolveRoot', { workspaceFolder: 7, relativeRoot: null })))
})

test('every mutation carries a command id', () => {
  for (const [method, spec] of Object.entries(STUDIO_AGENT_SETUP_METHODS))
    if (spec.mutation) assert.ok(refused(parseStudioMethodParams(method as never, {})), method)
})

test('an MCP sync keeps its own members', () => {
  const settings = { syncEnabled: true, servers: {} }
  assert.deepEqual(
    ok(
      parseStudioMethodParams('mcp.sync', {
        commandId: 'c',
        workspaceRoot: '/a',
        settings,
        write: true,
        injected: 1,
      }),
    ),
    { commandId: 'c', workspaceRoot: '/a', settings, write: true },
  )
  assert.ok(refused(parseStudioMethodParams('mcp.sync', { commandId: 'c', workspaceRoot: '/a', settings: [] })))
  assert.deepEqual(
    ok(parseStudioMethodParams('mcp.sync', { commandId: 'c', workspaceRoot: '/a', settings, agentSetup: 'global' })),
    { commandId: 'c', workspaceRoot: '/a', settings, agentSetup: 'global' },
  )
  assert.ok(
    refused(parseStudioMethodParams('mcp.sync', { commandId: 'c', workspaceRoot: '/a', settings, agentSetup: 'both' })),
  )
  assert.deepEqual(ok(parseStudioMethodParams('agentConfig.detect', { sources: ['codex', 'other'] })), {
    sources: ['codex'],
  })
})

test('reading is files:read or providers:read; writing what CLIs run, or listing the GitHub account’s repositories, an owner’s', () => {
  assert.deepEqual(STUDIO_METHOD_ACCESS['knowledge.resolveRoot'], { permissions: ['filesystem:read'] })
  assert.deepEqual(STUDIO_METHOD_ACCESS['builtinSkills.list'], { permissions: ['providers:read'] })
  const owners = Object.keys(STUDIO_AGENT_SETUP_METHODS).filter((method) => {
    const access = STUDIO_METHOD_ACCESS[method as keyof typeof STUDIO_METHOD_ACCESS]
    return 'permissions' in access && access.owner !== undefined
  })
  assert.deepEqual(owners.sort(), ['agentConfig.adopt', 'knowledgeBase.repositories', 'mcp.sync'])
})

test('the area skills are no longer on the wire', () => {
  for (const method of ['areaSkills.get', 'areaSkills.setEnabled', 'areaSkills.dismiss'])
    assert.equal(method in STUDIO_METHOD_ACCESS, false, method)
  assert.equal('areaSkills.changed' in STUDIO_TOPICS, false)
})
