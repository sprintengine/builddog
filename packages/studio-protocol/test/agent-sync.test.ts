import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  STUDIO_AGENT_SYNC_METHODS,
  STUDIO_AGENT_SYNC_TOPICS,
  agentInstructionsItem,
  agentSetupItem,
  isAgentSyncItem,
  isAgentSyncSetupPath,
  readAgentSyncSetup,
  readAgentSyncVersion,
  readContainerAgentSetups,
} from '../src/agent-sync'
import {
  STUDIO_AGENT_SYNC_CAPABILITY,
  STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  STUDIO_AGENT_SYNC_SETTLE_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUPS_CAPABILITY,
  STUDIO_CAPABILITIES,
  STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY,
} from '../src/handshake'
import { STUDIO_METHODS, STUDIO_TOPICS, parseStudioMethodParams } from '../src/methods'

const SUM = 'a'.repeat(64)
const refusal = (parsed: { ok: boolean; code?: string }) => (parsed.ok ? null : parsed.code)

test('a paired machine reads versions on its workspace read; a whole setup, and everything that settles sync, is an owner’s', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_AGENT_SYNC_CAPABILITY))
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_AGENT_SYNC_SETUPS_CAPABILITY))
  for (const [method, spec] of Object.entries(STUDIO_AGENT_SYNC_METHODS)) {
    const capability =
      method === 'agentSync.readSetup'
        ? STUDIO_AGENT_SYNC_SETUPS_CAPABILITY
        : method === 'agentSync.setup' || method === 'agentSync.setSetup'
          ? STUDIO_AGENT_SYNC_SETUP_CAPABILITY
          : method === 'agentSync.importOffer' || method === 'agentSync.import'
            ? STUDIO_AGENT_SETUP_IMPORT_CAPABILITY
            : method === 'agentSync.receiveSetups'
              ? STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY
              : method === 'agentSync.settle' || method === 'agentSync.compare'
                ? STUDIO_AGENT_SYNC_SETTLE_CAPABILITY
                : STUDIO_AGENT_SYNC_CAPABILITY
    assert.equal(spec.capability, capability, method)
    assert.equal(STUDIO_METHODS[method as keyof typeof STUDIO_METHODS], spec, method)
  }
  for (const method of ['agentSync.versions', 'agentSync.read'] as const) {
    assert.equal(STUDIO_AGENT_SYNC_METHODS[method].scope, 'workspaces:read', method)
    assert.equal(STUDIO_AGENT_SYNC_METHODS[method].owner, undefined, method)
    assert.equal(STUDIO_AGENT_SYNC_METHODS[method].mutation, false, method)
  }
  for (const method of ['agentSync.readSetup', 'agentSync.state', 'agentSync.setSettings', 'agentSync.settle'] as const)
    assert.ok(STUDIO_AGENT_SYNC_METHODS[method].owner, method)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.settle'].mutation, true)
  assert.ok(STUDIO_AGENT_SYNC_METHODS['agentSync.compare'].owner)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.compare'].mutation, false)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.readSetup'].mutation, false)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.setSettings'].mutation, true)
  assert.ok(STUDIO_AGENT_SYNC_TOPICS['agentSync.changed'].owner)
  assert.equal(STUDIO_TOPICS['agentSync.changed'], STUDIO_AGENT_SYNC_TOPICS['agentSync.changed'])
})

test('an item is <kind>:<name>, so later kinds fit the same methods', () => {
  assert.equal(agentInstructionsItem('claude-code'), 'instructions:claude-code')
  assert.equal(agentSetupItem('codex'), 'setup:codex')
  assert.equal(isAgentSyncItem('setup:codex'), true)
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
  // Shared is kept when it is true, and anything else reads as a version that was never shared.
  assert.deepEqual(readAgentSyncVersion({ ...version, shared: true }), { ...version, shared: true })
  assert.deepEqual(readAgentSyncVersion({ ...version, shared: 'yes' }), version)
  assert.equal(readAgentSyncVersion(null), null)
  const long = readAgentSyncVersion({ ...version, lineage: Array.from({ length: 100 }, () => version.lineage[0]) })
  assert.equal(long?.lineage.length, 64)
})

test('a setup another machine sends stays inside its folder, names each file once, and carries base64', () => {
  const version = { id: 'b'.repeat(32), checksum: SUM, lineage: [], aliases: [], at: 1 }
  const setup = {
    version,
    home: '/Users/dev',
    files: [
      { path: 'CLAUDE.md', data: 'IyBoaQo=' },
      { path: 'hooks/run.sh', data: 'AAEC/w==', executable: true },
    ],
  }
  assert.deepEqual(readAgentSyncSetup({ ...setup, extra: 1 }), setup)
  for (const path of ['', '/etc/passwd', '../x', 'a/../b', 'a//b', 'a\\b', 'C:x', './a'])
    assert.equal(isAgentSyncSetupPath(path), false, path)
  assert.equal(readAgentSyncSetup({ ...setup, files: [{ path: '../x', data: '' }] }), null)
  assert.equal(readAgentSyncSetup({ ...setup, files: [setup.files[0], setup.files[0]] }), null)
  assert.equal(readAgentSyncSetup({ ...setup, files: [{ path: 'a', data: 'not base64!' }] }), null)
  assert.equal(readAgentSyncSetup({ ...setup, files: [{ path: 'a', data: '', executable: 'yes' }] }), null)
  assert.equal(readAgentSyncSetup({ ...setup, home: '' }), null)
  assert.deepEqual(readAgentSyncSetup({ ...setup, links: ['skills'] }), { ...setup, links: ['skills'] })
  assert.equal(readAgentSyncSetup({ ...setup, links: ['../out'] }), null)
  assert.equal(readAgentSyncSetup({ ...setup, version: null }), null)
})

test('params are read member by member, and anything else is refused', () => {
  assert.deepEqual(parseStudioMethodParams('agentSync.versions', { anything: 1 }), { ok: true, params: {} })
  assert.deepEqual(parseStudioMethodParams('agentSync.read', { item: 'instructions:codex', x: 1 }), {
    ok: true,
    params: { item: 'instructions:codex' },
  })
  assert.equal(refusal(parseStudioMethodParams('agentSync.read', { item: '../../etc/passwd' })), 'invalid_params')
  assert.deepEqual(parseStudioMethodParams('agentSync.readSetup', { item: 'setup:codex' }), {
    ok: true,
    params: { item: 'setup:codex' },
  })

  // Only the switch is a setting now: anything else that an older build sends is dropped.
  assert.deepEqual(
    parseStudioMethodParams('agentSync.setSettings', { commandId: 'c', enabled: true, autoApply: true, paths: {} }),
    { ok: true, params: { commandId: 'c', enabled: true } },
  )
  assert.equal(refusal(parseStudioMethodParams('agentSync.setSettings', { enabled: true })), 'invalid_params')
  assert.equal(
    refusal(parseStudioMethodParams('agentSync.setSettings', { commandId: 'c', enabled: 'yes' })),
    'invalid_params',
  )

  // The person's answer names a setup, a paired machine, and the side that is kept.
  const settle = { commandId: 'c', item: 'setup:codex', machineName: 'mac-mini', keep: 'theirs' }
  assert.deepEqual(parseStudioMethodParams('agentSync.settle', { ...settle, x: 1 }), { ok: true, params: settle })
  assert.equal(refusal(parseStudioMethodParams('agentSync.settle', { ...settle, keep: 'both' })), 'invalid_params')
  assert.equal(
    refusal(parseStudioMethodParams('agentSync.settle', { ...settle, item: 'instructions:codex' })),
    'invalid_params',
  )
  assert.equal(refusal(parseStudioMethodParams('agentSync.settle', { ...settle, machineName: '' })), 'invalid_params')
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

test('the one-time import is an owner’s, and names its runtimes', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_AGENT_SETUP_IMPORT_CAPABILITY))
  assert.ok(STUDIO_AGENT_SYNC_METHODS['agentSync.importOffer'].owner)
  assert.ok(STUDIO_AGENT_SYNC_METHODS['agentSync.import'].owner)
  assert.equal(STUDIO_AGENT_SYNC_METHODS['agentSync.import'].mutation, true)
  assert.deepEqual(parseStudioMethodParams('agentSync.import', { commandId: 'c', runtimes: ['claude', 'claude'] }), {
    ok: true,
    params: { commandId: 'c', runtimes: ['claude'] },
  })
  for (const bad of [{ commandId: 'c' }, { commandId: 'c', runtimes: ['../x'] }, { runtimes: [] }])
    assert.equal(refusal(parseStudioMethodParams('agentSync.import', bad)), 'invalid_params', JSON.stringify(bad))
})

test('a container takes its desktop’s setups from its owner alone, each read as a setup is', () => {
  assert.ok((STUDIO_CAPABILITIES as readonly string[]).includes(STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY))
  const spec = STUDIO_AGENT_SYNC_METHODS['agentSync.receiveSetups']
  assert.ok(spec.owner)
  assert.equal(spec.mutation, true)
  assert.deepEqual(parseStudioMethodParams('agentSync.receiveSetups', { commandId: 'c', uploadId: 'u', x: 1 }), {
    ok: true,
    params: { commandId: 'c', uploadId: 'u' },
  })
  assert.equal(refusal(parseStudioMethodParams('agentSync.receiveSetups', { commandId: 'c' })), 'invalid_params')

  const sent = {
    home: '/Users/dev',
    setups: [
      {
        item: 'setup:claude-code',
        folder: '/Users/dev/.builddog/agents/claude',
        files: [{ path: 'CLAUDE.md', data: 'aGk=' }],
      },
    ],
  }
  assert.deepEqual(readContainerAgentSetups(sent), sent)
  const one = sent.setups[0]!
  assert.equal(readContainerAgentSetups({ ...sent, setups: [one, one] }), null)
  assert.equal(readContainerAgentSetups({ ...sent, setups: [{ ...one, item: 'instructions:codex' }] }), null)
  assert.equal(readContainerAgentSetups({ ...sent, setups: [{ ...one, folder: '' }] }), null)
  assert.equal(readContainerAgentSetups({ ...sent, setups: [{ ...one, files: [{ path: '../x', data: '' }] }] }), null)
  assert.equal(readContainerAgentSetups({ setups: [] }), null)
})
