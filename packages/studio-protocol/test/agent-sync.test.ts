import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  STUDIO_AGENT_SYNC_METHODS,
  STUDIO_AGENT_SYNC_TOPICS,
  agentInstructionsItem,
  isAgentSyncItem,
  readAgentSyncVersion,
} from '../src/agent-sync'
import { STUDIO_AGENT_SYNC_CAPABILITY, STUDIO_AGENT_SYNC_SETUP_CAPABILITY, STUDIO_CAPABILITIES } from '../src/handshake'
import { STUDIO_METHODS, STUDIO_TOPICS, parseStudioMethodParams } from '../src/methods'

const SUM = 'a'.repeat(64)
const refusal = (parsed: { ok: boolean; code?: string }) => (parsed.ok ? null : parsed.code)

test('a paired machine reads on its workspace read; everything that settles sync is an owner’s', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_AGENT_SYNC_CAPABILITY))
  const setupMethods = new Set(['agentSync.setup', 'agentSync.setSetup'])
  for (const [method, spec] of Object.entries(STUDIO_AGENT_SYNC_METHODS)) {
    assert.equal(
      spec.capability,
      setupMethods.has(method) ? STUDIO_AGENT_SYNC_SETUP_CAPABILITY : STUDIO_AGENT_SYNC_CAPABILITY,
      method,
    )
    assert.equal(STUDIO_METHODS[method as keyof typeof STUDIO_METHODS], spec, method)
  }
  for (const method of ['agentSync.versions', 'agentSync.read'] as const) {
    assert.equal(STUDIO_AGENT_SYNC_METHODS[method].scope, 'workspaces:read', method)
    assert.equal(STUDIO_AGENT_SYNC_METHODS[method].owner, undefined, method)
    assert.equal(STUDIO_AGENT_SYNC_METHODS[method].mutation, false, method)
  }
  for (const method of ['agentSync.state', 'agentSync.setSettings', 'agentSync.compare', 'agentSync.apply'] as const)
    assert.ok(STUDIO_AGENT_SYNC_METHODS[method].owner, method)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.apply'].mutation, true)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.setSettings'].mutation, true)
  assert.ok(STUDIO_AGENT_SYNC_TOPICS['agentSync.changed'].owner)
  assert.equal(STUDIO_TOPICS['agentSync.changed'], STUDIO_AGENT_SYNC_TOPICS['agentSync.changed'])
})

test('an item is <kind>:<name>, so later kinds fit the same methods', () => {
  assert.equal(agentInstructionsItem('claude-code'), 'instructions:claude-code')
  assert.equal(isAgentSyncItem('instructions:claude-code'), true)
  assert.equal(isAgentSyncItem('skill:claude-code/review'), true)
  for (const bad of ['', 'claude-code', ':x', 'Instructions:x', 'instructions:', 'a:b c', 42, null])
    assert.equal(isAgentSyncItem(bad), false, String(bad))
})

test('a version another machine sends is read with care', () => {
  const ID = 'b'.repeat(32)
  const version = { id: ID, checksum: SUM, lineage: [{ id: 'c'.repeat(32), checksum: SUM }], aliases: [], at: 1 }
  assert.deepEqual(readAgentSyncVersion({ ...version, extra: true, machine: 'mac-mini' }), version)
  assert.equal(readAgentSyncVersion({ ...version, id: 'nope' }), null)
  assert.equal(readAgentSyncVersion({ ...version, checksum: 'nope' }), null)
  assert.equal(readAgentSyncVersion({ ...version, lineage: ['nope'] }), null)
  assert.equal(readAgentSyncVersion({ ...version, lineage: [{ id: ID, checksum: 'nope' }] }), null)
  assert.equal(readAgentSyncVersion({ ...version, aliases: ['nope'] }), null)
  const named = { ...version, lineage: [{ ...version.lineage[0]!, aliases: [ID] }] }
  assert.deepEqual(readAgentSyncVersion(named), named)
  assert.equal(readAgentSyncVersion({ ...version, lineage: [{ ...version.lineage[0]!, aliases: ['nope'] }] }), null)
  assert.equal(readAgentSyncVersion({ ...version, at: 'soon' }), null)
  assert.equal(readAgentSyncVersion(null), null)
  const long = readAgentSyncVersion({ ...version, lineage: Array.from({ length: 100 }, () => version.lineage[0]) })
  assert.equal(long?.lineage.length, 64)
})

test('params are read member by member, and anything else is refused', () => {
  assert.deepEqual(parseStudioMethodParams('agentSync.versions', { anything: 1 }), { ok: true, params: {} })
  assert.deepEqual(parseStudioMethodParams('agentSync.read', { item: 'instructions:codex', x: 1 }), {
    ok: true,
    params: { item: 'instructions:codex' },
  })
  assert.equal(refusal(parseStudioMethodParams('agentSync.read', { item: '../../etc/passwd' })), 'invalid_params')

  assert.deepEqual(
    parseStudioMethodParams('agentSync.setSettings', {
      commandId: 'c',
      enabled: true,
      paths: { 'claude-code': '~/dotfiles/CLAUDE.md', codex: null, opencode: '  ' },
    }),
    {
      ok: true,
      params: {
        commandId: 'c',
        enabled: true,
        paths: { 'claude-code': '~/dotfiles/CLAUDE.md', codex: null, opencode: null },
      },
    },
  )
  assert.equal(refusal(parseStudioMethodParams('agentSync.setSettings', { enabled: true })), 'invalid_params')
  assert.equal(
    refusal(parseStudioMethodParams('agentSync.setSettings', { commandId: 'c', enabled: 'yes' })),
    'invalid_params',
  )

  const apply = { commandId: 'c', item: 'instructions:codex', connectionId: 'conn', checksum: SUM, keep: 'incoming' }
  assert.deepEqual(parseStudioMethodParams('agentSync.apply', apply), { ok: true, params: apply })
  assert.deepEqual(parseStudioMethodParams('agentSync.apply', { ...apply, localChecksum: null }), {
    ok: true,
    params: { ...apply, localChecksum: null },
  })
  for (const bad of [
    { ...apply, keep: 'both' },
    { ...apply, checksum: 'abc' },
    { ...apply, commandId: undefined },
    { ...apply, localChecksum: 'abc' },
  ])
    assert.equal(refusal(parseStudioMethodParams('agentSync.apply', bad)), 'invalid_params', JSON.stringify(bad))
})

test('anyone who reads the workspaces reads a machine’s setup, and only the owner chooses it', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_AGENT_SYNC_SETUP_CAPABILITY))
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.setup'].scope, 'workspaces:read')
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.setup'].owner, undefined)
  assert.ok(STUDIO_AGENT_SYNC_METHODS['agentSync.setSetup'].owner)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.setSetup'].mutation, true)
  assert.equal(STUDIO_AGENT_SYNC_TOPICS['agentSync.setupChanged'].owner, undefined)
  assert.equal(STUDIO_TOPICS['agentSync.setupChanged'], STUDIO_AGENT_SYNC_TOPICS['agentSync.setupChanged'])
  assert.deepEqual(parseStudioMethodParams('agentSync.setSetup', { commandId: 'c', setup: 'global', x: 1 }), {
    ok: true,
    params: { commandId: 'c', setup: 'global' },
  })
  for (const bad of [{ commandId: 'c', setup: 'mine' }, { setup: 'global' }])
    assert.equal(refusal(parseStudioMethodParams('agentSync.setSetup', bad)), 'invalid_params', JSON.stringify(bad))
})
