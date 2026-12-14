import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import type { AgentSyncService } from '../agent-sync/agent-sync-service'
import {
  AGENT_SETUP_FILE,
  chatAgentSetup,
  machineAgentSetup,
  readAgentSetupFile,
  setAgentSetupFolder,
  setChatAgentSetupResolver,
} from '../platform/agent-setup-mode'
import { createAgentSetupModeService, syncOutsideGlobalSetup } from './agent-setup-mode-service'

// The machine's choice between BuildDog's own setup and the person's global
// one: kept in the data folder, told to the shell and to each window, and
// keeping sync from offering or taking anything while it is global.

afterEach(() => {
  setAgentSetupFolder(null)
  setChatAgentSetupResolver(null)
})

test('a machine uses BuildDog’s own setup until the person chooses, and keeps the choice in its data folder', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'agent-setup-'))
  const chosen: string[] = []
  const pushed: string[] = []
  const service = createAgentSetupModeService({
    dataDir: () => dataDir,
    onChosen: (setup, previous) => chosen.push(`${previous}->${setup}`),
  })
  service.onChanged(({ setup }) => pushed.push(setup))
  assert.equal(service.get(), 'builddog')

  assert.equal(service.set('global'), 'global')
  assert.equal(machineAgentSetup(), 'global')
  assert.equal(readAgentSetupFile(dataDir), 'global')
  assert.match(readFileSync(join(dataDir, AGENT_SETUP_FILE), 'utf8'), /"setup": "global"/)
  service.set('global')
  assert.deepEqual(chosen, ['builddog->global'], 'choosing the one in use changes nothing')
  assert.deepEqual(pushed, ['global'])

  // Another start reads it back.
  setAgentSetupFolder(dataDir)
  assert.equal(machineAgentSetup(), 'global')
})

test('a chat runs in the setup on its record, and one with none takes the machine’s', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'agent-setup-'))
  const service = createAgentSetupModeService({ dataDir: () => dataDir })
  const records = new Map<string, 'builddog' | 'global' | undefined>([
    ['old', 'builddog'],
    ['new', undefined],
  ])
  setChatAgentSetupResolver(({ agentId }) => {
    if (!records.has(agentId)) return null
    const kept = records.get(agentId)
    if (kept) return kept
    records.set(agentId, machineAgentSetup())
    return machineAgentSetup()
  })
  service.set('global')
  assert.equal(
    chatAgentSetup({ workspaceId: 'w', agentId: 'old' }),
    'builddog',
    'an earlier chat resumes where it started',
  )
  assert.equal(chatAgentSetup({ workspaceId: 'w', agentId: 'new' }), 'global')
  service.set('builddog')
  assert.equal(chatAgentSetup({ workspaceId: 'w', agentId: 'new' }), 'global', 'its first answer is kept')
  assert.equal(chatAgentSetup(null), 'builddog', 'an agent that is no chat’s uses the machine’s')
})

test('sync on a machine in global mode offers nothing, takes nothing and reads nothing before a launch', async () => {
  let setup: 'builddog' | 'global' = 'global'
  let launches = 0
  const inner = {
    versions: async () => ({ enabled: true, items: [] }),
    read: async () => ({ ok: true, value: { text: 'x' } }),
    apply: async () => ({ ok: true, value: {} }),
    beforeAgentLaunch: () => void (launches += 1),
  } as unknown as AgentSyncService
  const sync = syncOutsideGlobalSetup(inner, () => setup)
  assert.deepEqual(await sync.versions(), { enabled: false, items: [] })
  assert.equal((await sync.read('instructions:claude-code')).ok, false)
  assert.equal(
    (
      await sync.apply({
        item: 'instructions:claude-code',
        connectionId: 'c',
        checksum: 'a'.repeat(64),
        keep: 'incoming',
      })
    ).ok,
    false,
  )
  sync.beforeAgentLaunch()
  assert.equal(launches, 0)

  setup = 'builddog'
  assert.deepEqual(await sync.versions(), { enabled: true, items: [] })
  assert.equal((await sync.read('instructions:claude-code')).ok, true)
  sync.beforeAgentLaunch()
  assert.equal(launches, 1)
})
