import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { PersonSettings } from '../../../packages/studio-protocol/src/public'
import { createAgentLaunchSettingsStore } from '../../main/launch-settings-store'
import { createSettledChatsSettingsStore } from '../../main/settled-chats-settings-store'
import { createTextGenerationSettingsStore } from '../../main/text-generation/text-generation-settings-store'
import { machineLaunchEnvOf } from '../../shared/person-settings'
import { createPersonSettingsReceiver, withAgentSetup } from './person-settings-receiver'

// A server that a desktop owns takes the person's settings into its own
// stores, as system writes, and a later push replaces an earlier one. The
// usage-limit switch waits until the server has read its own resumes, since
// that read would otherwise put back what the file held.

function pushed(overrides: Partial<PersonSettings> = {}): PersonSettings {
  return {
    launch: {
      lastSelectedCli: 'codex',
      lastAgentSpawnPermissionPreset: null,
      cliPermissionPresets: {},
      cliPermissionModes: {},
      worktreeBranchPrefix: 'feat',
      autoCompactChats: true,
      speech: null,
    },
    cliModels: { 'claude-code': { models: ['opus'] } },
    textGeneration: { enabled: false, engine: null, writingStyle: { mode: 'conventional', instructions: '' } },
    settledChats: { settleOnPullRequestMerge: false, keepChatsWithOpenPullRequest: true, autoSettleAfterDays: 7 },
    usageLimitAutoResume: false,
    ...overrides,
  }
}

async function server() {
  const dir = await mkdtemp(join(tmpdir(), 'person-settings-'))
  const launchSettings = createAgentLaunchSettingsStore({ resolveUserDataDir: () => dir })
  launchSettings.update({ cliRuntimes: { 'claude-code': { command: '/srv/claude' } } }, 'ui')
  const textGeneration = createTextGenerationSettingsStore({ resolveUserDataDir: () => dir })
  const settledChats = createSettledChatsSettingsStore({ resolveUserDataDir: () => dir })
  let read: () => void = () => undefined
  const switches: boolean[] = []
  const receiver = createPersonSettingsReceiver({
    launchSettings,
    textGeneration,
    settledChats,
    usageLimitResumes: {
      ready: new Promise<void>((resolve) => (read = resolve)),
      setAuto: (enabled) => switches.push(enabled),
    },
  })
  return { launchSettings, textGeneration, settledChats, receiver, switches, read: () => read() }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test('the person’s settings land in each of the server’s own stores, as system writes', async () => {
  const here = await server()
  here.receiver.apply(pushed())
  const record = here.launchSettings.getRecord()!
  assert.equal(record.lastWrite.actor, 'system')
  assert.equal(record.settings.autoCompactChats, true)
  assert.equal(record.settings.worktreeBranchPrefix, 'feat')
  assert.equal(record.settings.lastSelectedCli, 'codex')
  assert.deepEqual(record.settings.cliRuntimes, { 'claude-code': { command: '/srv/claude', models: ['opus'] } })
  assert.equal(here.textGeneration.get().enabled, false)
  assert.equal(here.textGeneration.get().writingStyle.mode, 'conventional')
  assert.equal(here.settledChats.known(), true)
  assert.equal(here.settledChats.get().autoSettleAfterDays, 7)

  // The switch waits for the server's own read of its resumes; then the newest one asked for lands.
  assert.deepEqual(here.switches, [])
  here.receiver.apply(pushed({ usageLimitAutoResume: true }))
  here.read()
  await settle()
  assert.equal(here.switches.at(-1), true)

  // The same push again writes nothing; a later one replaces the earlier.
  const revision = here.launchSettings.getRecord()!.revision
  here.receiver.apply(pushed({ usageLimitAutoResume: true }))
  assert.equal(here.launchSettings.getRecord()!.revision, revision)
  here.receiver.apply(pushed({ launch: { ...pushed().launch, autoCompactChats: false } }))
  assert.equal(here.launchSettings.get().autoCompactChats, false)
})

test('a WSL distribution takes its own entry as its CLI commands and its launch environment', async () => {
  const here = await server()
  here.receiver.apply(
    pushed({
      machine: {
        cliCommands: { 'claude-code': '/home/dev/.local/bin/claude', codex: '/home/dev/bin/codex' },
        env: { HTTPS_PROXY: 'http://proxy.example.com:8080' },
      },
    }),
  )
  const settings = here.launchSettings.get()
  assert.deepEqual(settings.cliRuntimes, {
    'claude-code': { command: '/home/dev/.local/bin/claude', models: ['opus'] },
    codex: { command: '/home/dev/bin/codex' },
  })
  assert.deepEqual(machineLaunchEnvOf(settings), { HTTPS_PROXY: 'http://proxy.example.com:8080' })
})

test('the settled chats are left alone while the desktop has not heard the person’s choice', async () => {
  const here = await server()
  const { settledChats: _none, ...rest } = pushed()
  here.receiver.apply(rest)
  assert.equal(here.settledChats.known(), false)
})

test('the agents’ setup is chosen through the server’s own setup service', async () => {
  const here = await server()
  const chosen: string[] = []
  const receiver = withAgentSetup(here.receiver, { set: (setup) => (chosen.push(setup), setup) })
  receiver.apply(pushed({ agentSetup: 'global' }))
  assert.deepEqual(chosen, ['global'])
  assert.equal(here.launchSettings.get().autoCompactChats, true)
  // A desktop older than the field leaves the server's own choice alone.
  receiver.apply(pushed())
  assert.deepEqual(chosen, ['global'])
})
