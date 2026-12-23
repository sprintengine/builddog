import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  STUDIO_AGENT_SYNC_METHODS,
  STUDIO_AGENT_SYNC_TOPICS,
  agentSetupItem,
  isAgentSyncSetupPath,
  readContainerAgentSetups,
} from '../src/agent-sync'
import {
  STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  STUDIO_CAPABILITIES,
  STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY,
} from '../src/handshake'
import { STUDIO_METHODS, STUDIO_TOPICS, parseStudioMethodParams } from '../src/methods'

const refusal = (parsed: { ok: boolean; code?: string }) => (parsed.ok ? null : parsed.code)

test('every method and topic asks for the capability that serves it', () => {
  for (const [method, spec] of Object.entries(STUDIO_AGENT_SYNC_METHODS)) {
    const capability =
      method === 'agentSync.receiveSetups'
        ? STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY
        : method.startsWith('agentSync.import')
          ? STUDIO_AGENT_SETUP_IMPORT_CAPABILITY
          : STUDIO_AGENT_SYNC_SETUP_CAPABILITY
    assert.equal(spec.capability, capability, method)
    assert.equal(STUDIO_METHODS[method as keyof typeof STUDIO_METHODS], spec, method)
  }
})

test('the path of a file in a setup stays inside its folder', () => {
  assert.equal(agentSetupItem('codex'), 'setup:codex')
  assert.equal(isAgentSyncSetupPath('hooks/run.sh'), true)
  for (const path of ['', '/etc/passwd', '../x', 'a/../b', 'a//b', 'a\\b', 'C:x', './a'])
    assert.equal(isAgentSyncSetupPath(path), false, path)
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
  const files = [
    { path: 'CLAUDE.md', data: 'aGk=' },
    { path: 'hooks/run.sh', data: 'AAEC/w==', executable: true },
  ]
  const more = { ...sent, setups: [{ ...one, files, links: ['skills'] }] }
  assert.deepEqual(readContainerAgentSetups(more), more)
  for (const bad of [
    { files: [{ path: '../x', data: '' }] },
    { files: [files[0], files[0]] },
    { files: [{ path: 'a', data: 'not base64!' }] },
    { files: [{ path: 'a', data: '', executable: 'yes' }] },
    { links: ['../out'] },
  ])
    assert.equal(readContainerAgentSetups({ ...sent, setups: [{ ...one, ...bad }] }), null, JSON.stringify(bad))
  assert.equal(readContainerAgentSetups({ setups: [] }), null)
})
