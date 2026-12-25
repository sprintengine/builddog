import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  normalizeAgentLaunchSettings,
  normalizeAgentLaunchSettingsPatch,
} from './launch-settings'
import {
  isPersonPreference,
  readPersonPreferences,
  writePersonPreferences,
  type PreferenceSources,
} from './person-preferences'
import { stableJson } from './stable-json'
import { DESKTOP_LAUNCH_FIELDS } from './person-settings'
import { normalizeTextGenerationSettings } from './text-generation/contract'
import { normalizeSettledChatsSettings } from './workspace-settlement'

const untouched = (): PreferenceSources => ({
  launch: emptyAgentLaunchSettings(),
  textGeneration: normalizeTextGenerationSettings(undefined),
  settledChats: normalizeSettledChatsSettings(undefined),
  usageLimitAutoResume: true,
})

/** Sources with something chosen in every preference. */
const chosen = (): PreferenceSources => ({
  launch: normalizeAgentLaunchSettings({
    cliRuntimes: { codex: { command: '/Users/dev/bin/codex', models: ['one'], removedModels: ['two'] } },
    lastSelectedCli: 'codex',
    lastAgentSpawnPermissionPreset: 'bypass',
    cliPermissionPresets: { codex: 'none' },
    cliPermissionModes: { codex: 'plan' },
    worktreeBranchPrefix: 'dev/',
    autoCompactChats: true,
    speech: { provider: 'local', polish: true, language: 'en', dictionary: [{ term: 'BuildDog', misspellings: [] }] },
  }),
  textGeneration: {
    ...normalizeTextGenerationSettings(undefined),
    enabled: false,
    engine: { cli: 'codex', model: '' },
  },
  settledChats: { settleOnPullRequestMerge: false, keepChatsWithOpenPullRequest: false, autoSettleAfterDays: 7 },
  usageLimitAutoResume: false,
})

/** The sources once the writes are in, as the stores would hold them. */
function written(sources: PreferenceSources, changes: Map<string, unknown>): PreferenceSources {
  const writes = writePersonPreferences(sources, changes)
  return {
    launch: writes.launch
      ? applyAgentLaunchSettingsPatch(sources.launch, normalizeAgentLaunchSettingsPatch(writes.launch))
      : sources.launch,
    textGeneration: writes.textGeneration ?? sources.textGeneration,
    settledChats: writes.settledChats ?? sources.settledChats,
    usageLimitAutoResume: writes.usageLimitAutoResume ?? sources.usageLimitAutoResume,
  }
}

test('a desktop where nothing was chosen has no preferences', () => {
  assert.deepEqual([...readPersonPreferences(untouched())], [])
  // Dictation settings that were opened and put back are nothing chosen, too.
  const sources = untouched()
  sources.launch.speech = { provider: null, polish: null, language: null, dictionary: [] }
  assert.deepEqual([...readPersonPreferences(sources)], [])
})

test('every setting that is the person’s has a preference, and the agents’ setup and the last agent used have none', () => {
  const fields = [...readPersonPreferences(chosen()).keys()]
  for (const field of DESKTOP_LAUNCH_FIELDS) assert.ok(fields.includes(field), field)
  for (const field of ['cliRuntimes/codex/models', 'textGeneration/engine', 'settledChats/autoSettleAfterDays'])
    assert.ok(fields.includes(field), field)
  assert.ok(fields.every(isPersonPreference))
  assert.equal(isPersonPreference('agentSetup'), false)
  assert.equal(isPersonPreference('lastSelectedCli'), false)
  assert.equal(fields.includes('lastSelectedCli'), false)
  assert.equal(isPersonPreference('cliRuntimes/codex/command'), false)
})

test('every preference that one desktop reads is read the same once another has taken it', () => {
  const taken = written(untouched(), readPersonPreferences(chosen()))
  assert.equal(
    stableJson([...readPersonPreferences(taken)].sort()),
    stableJson([...readPersonPreferences(chosen())].sort()),
  )
  // The command is a path on the other machine, and stays there.
  assert.equal(taken.launch.cliRuntimes.codex?.command, '')
})

test('a preference that is taken away goes back to its default, and this machine keeps its own command', () => {
  const nothing = new Map([...readPersonPreferences(chosen()).keys()].map((field) => [field, null] as const))
  const taken = written(chosen(), nothing)
  assert.deepEqual([...readPersonPreferences(taken)], [])
  assert.deepEqual(taken.launch.cliRuntimes, { codex: { command: '/Users/dev/bin/codex' } })
})

test('taking the permission presets alone leaves the modes that are here', () => {
  const taken = written(chosen(), new Map([['cliPermissionPresets', { codex: 'bypass' }]]))
  assert.deepEqual(taken.launch.cliPermissionPresets, { codex: 'bypass' })
  assert.deepEqual(taken.launch.cliPermissionModes, chosen().launch.cliPermissionModes)
})

test('taking one preference changes no other', () => {
  const taken = written(chosen(), new Map([['settledChats/autoSettleAfterDays', 14]]))
  const expected = readPersonPreferences(chosen()).set('settledChats/autoSettleAfterDays', 14)
  assert.deepEqual(readPersonPreferences(taken), expected)
})
