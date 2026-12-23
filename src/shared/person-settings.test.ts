import assert from 'node:assert/strict'
import { test } from 'vitest'

import { emptyExecutionHostSettings } from './execution-host'
import { emptyAgentLaunchSettings, normalizeAgentLaunchSettings, type AgentLaunchSettings } from './launch-settings'
import {
  CLI_RUNTIME_REACH,
  HOST_SETTINGS_REACH,
  LAUNCH_SETTINGS_REACH,
  OTHER_SETTINGS_REACH,
  PERSON_LAUNCH_FIELDS,
  SETTLED_CHATS_REACH,
  TEXT_GENERATION_REACH,
  machineLaunchEnvOf,
  personLaunchSettingsPatch,
  personSettingsFor,
  type PersonSettingsSources,
} from './person-settings'
import { normalizeSettledChatsSettings } from './workspace-settlement'
import { normalizeTextGenerationSettings } from './text-generation/contract'
import { applyAgentLaunchSettingsPatch } from './launch-settings'
import type { PersonSettings } from '../../packages/studio-protocol/src/public'

// The list of which settings are the person's and which are a machine's, and
// what the desktop hands a server it owns from it. The type check already
// refuses a launch setting that the list does not name; these say the same
// of the record as it is really read, and that only what the list marks
// `person` (and a WSL distribution's own entry, to that distribution) travels.

/** A record with something chosen in every field, as the store reads one. */
function everyFieldSet(): AgentLaunchSettings {
  return normalizeAgentLaunchSettings({
    cliRuntimes: { 'claude-code': { command: '/Users/dev/bin/claude', models: ['opus'], removedModels: ['haiku'] } },
    hosts: {
      'wsl:Ubuntu': {
        enabled: true,
        cliCommands: { 'claude-code': '/home/dev/.local/bin/claude' },
        env: { HTTPS_PROXY: 'http://proxy.example.com:8080' },
        shell: '/bin/zsh',
        serverTransport: 'stdio',
      },
    },
    machineMarks: { 'ssh:build-box': { kind: 'server', colour: 'teal', name: 'Build box' } },
    layoutTemplates: {
      'tpl-1': { name: 'Mine', layout: { type: 'row', children: [{ type: 'tabset', chats: true, tools: [] }] } },
    },
    mcp: { syncEnabled: true, servers: {} },
    projectKnowledgeRoots: { '/Users/dev/repo': 'notes' },
    lastSelectedCli: 'codex',
    lastAgentSpawnPermissionPreset: 'bypass',
    cliPermissionPresets: { codex: 'bypass' },
    cliPermissionModes: {},
    projectUsage: { '/Users/dev/repo': { score: 1, scoredAt: 1, lastUsedAt: 1, useCount: 1 } },
    worktreeBranchPrefix: 'feat',
    autoCompactChats: true,
    projectNewChatWorktree: { '/Users/dev/repo': false },
    dog: { enabled: true },
    residents: { enabled: true },
    speech: { provider: 'local', polish: true, language: 'en', dictionary: [{ term: 'BuildDog', misspellings: [] }] },
  })
}

function sources(launch: AgentLaunchSettings): PersonSettingsSources {
  return {
    launch,
    textGeneration: normalizeTextGenerationSettings(undefined),
    settledChats: normalizeSettledChatsSettings(undefined),
    usageLimitAutoResume: true,
    agentSetup: 'global',
  }
}

test('every field of the launch settings, as the store reads them, is in the list', () => {
  const read = everyFieldSet()
  assert.deepEqual(Object.keys(read).sort(), Object.keys(LAUNCH_SETTINGS_REACH).sort())
  // The fields that a fresh record leaves out are optional ones that the list names too.
  for (const field of Object.keys(emptyAgentLaunchSettings())) assert.ok(field in LAUNCH_SETTINGS_REACH, field)
  assert.deepEqual(Object.keys(read.cliRuntimes['claude-code']!).sort(), Object.keys(CLI_RUNTIME_REACH).sort())
  assert.deepEqual(Object.keys(read.hosts['wsl:Ubuntu']!).sort(), Object.keys(HOST_SETTINGS_REACH).sort())
  assert.deepEqual(
    Object.keys(normalizeSettledChatsSettings(undefined)).sort(),
    Object.keys(SETTLED_CHATS_REACH).sort(),
  )
  assert.deepEqual(
    Object.keys(normalizeTextGenerationSettings(undefined)).sort(),
    Object.keys(TEXT_GENERATION_REACH).sort(),
  )
})

test('every other store that the push carries is in the list, as the person’s', () => {
  const sent = personSettingsFor(sources(everyFieldSet()), 'ssh:build-box')
  const stores = Object.keys(sent).filter((key) => key !== 'launch' && key !== 'cliModels')
  assert.deepEqual(stores.sort(), ['agentSetup', 'settledChats', 'textGeneration', 'usageLimitAutoResume'])
  for (const store of stores)
    assert.equal(OTHER_SETTINGS_REACH[store as keyof typeof OTHER_SETTINGS_REACH], 'person', store)
})

test('only the fields that the list marks as the person’s travel', () => {
  const base = everyFieldSet()
  const sent = (launch: AgentLaunchSettings) => JSON.stringify(personSettingsFor(sources(launch), 'ssh:build-box'))
  const before = sent(base)
  const other = normalizeAgentLaunchSettings({
    cliRuntimes: { 'claude-code': { command: '/opt/claude', models: ['sonnet'] } },
    hosts: { 'wsl:Debian': { enabled: false, cliCommands: {}, env: {} } },
    machineMarks: {},
    mcp: { syncEnabled: false, servers: {} },
    projectKnowledgeRoots: {},
    lastSelectedCli: 'gemini',
    lastAgentSpawnPermissionPreset: 'manual',
    cliPermissionPresets: {},
    cliPermissionModes: { codex: 'plan' },
    projectUsage: {},
    worktreeBranchPrefix: 'fix',
    autoCompactChats: false,
    projectNewChatWorktree: {},
    dog: { enabled: false },
    speech: { provider: null, polish: false, language: null, dictionary: [] },
  })
  for (const field of Object.keys(LAUNCH_SETTINGS_REACH) as Array<keyof AgentLaunchSettings>) {
    const changed = { ...base, [field]: other[field] } as AgentLaunchSettings
    const travels = LAUNCH_SETTINGS_REACH[field] === 'person' || field === 'cliRuntimes'
    assert.equal(sent(changed) !== before, travels, `${field} ${travels ? 'travels' : 'stays'}`)
  }
  assert.deepEqual(PERSON_LAUNCH_FIELDS, [
    'lastSelectedCli',
    'lastAgentSpawnPermissionPreset',
    'cliPermissionPresets',
    'cliPermissionModes',
    'worktreeBranchPrefix',
    'autoCompactChats',
    'speech',
  ])
})

test('a CLI’s models travel and its command does not', () => {
  const settings = everyFieldSet()
  const sent = personSettingsFor(sources(settings), 'ssh:build-box')
  assert.deepEqual(sent.cliModels, { 'claude-code': { models: ['opus'], removedModels: ['haiku'] } })
  assert.ok(!JSON.stringify(sent).includes('/Users/dev/bin/claude'))
  // Another command, the same models: nothing new to send.
  const moved = {
    ...settings,
    cliRuntimes: { 'claude-code': { ...settings.cliRuntimes['claude-code']!, command: '' } },
  }
  assert.deepEqual(personSettingsFor(sources(moved), 'ssh:build-box'), sent)
})

test('a WSL distribution is sent its own entry, and no other server is sent one', () => {
  const settings = everyFieldSet()
  assert.deepEqual(personSettingsFor(sources(settings), 'wsl:Ubuntu').machine, {
    cliCommands: { 'claude-code': '/home/dev/.local/bin/claude' },
    env: { HTTPS_PROXY: 'http://proxy.example.com:8080' },
  })
  // A distribution that the desktop keeps nothing for is sent an empty entry, which clears what it held.
  assert.deepEqual(personSettingsFor(sources(settings), 'wsl:Debian').machine, { cliCommands: {}, env: {} })
  assert.equal(personSettingsFor(sources(settings), 'ssh:build-box').machine, undefined)
  // The settled chats travel only once the desktop has heard the person's choice.
  assert.equal(personSettingsFor({ ...sources(settings), settledChats: null }, 'ssh:build-box').settledChats, undefined)
})

test('a server takes the person’s fields and keeps its own command, unless it is the distribution the entry is for', () => {
  const desktop = everyFieldSet()
  const server = normalizeAgentLaunchSettings({
    cliRuntimes: {
      'claude-code': { command: '/srv/claude' },
      codex: { command: '/srv/codex', models: ['old-model'] },
    },
    worktreeBranchPrefix: 'mine',
    projectUsage: { '/home/dev/repo': { score: 2, scoredAt: 2, lastUsedAt: 2, useCount: 2 } },
  })

  const ssh = applyAgentLaunchSettingsPatch(
    server,
    personLaunchSettingsPatch(server, personSettingsFor(sources(desktop), 'ssh:build-box')),
  )
  assert.deepEqual(ssh.cliRuntimes, {
    'claude-code': { command: '/srv/claude', models: ['opus'], removedModels: ['haiku'] },
    // The desktop names no models for it: the server's own command stays, and its models go.
    codex: { command: '/srv/codex' },
  })
  assert.equal(ssh.lastSelectedCli, 'codex')
  assert.equal(ssh.worktreeBranchPrefix, 'feat')
  assert.equal(ssh.autoCompactChats, true)
  assert.deepEqual(ssh.speech, desktop.speech)
  // What is the machine's own is left as it was.
  assert.deepEqual(ssh.projectUsage, server.projectUsage)
  assert.deepEqual(ssh.hosts, {})
  assert.deepEqual(machineLaunchEnvOf(ssh), {})

  const wsl = applyAgentLaunchSettingsPatch(
    server,
    personLaunchSettingsPatch(server, personSettingsFor(sources(desktop), 'wsl:Ubuntu')),
  )
  assert.deepEqual(wsl.cliRuntimes, {
    'claude-code': { command: '/home/dev/.local/bin/claude', models: ['opus'], removedModels: ['haiku'] },
    // No command kept for it on the desktop, and no models: found on the distribution's own PATH.
  })
  assert.deepEqual(machineLaunchEnvOf(wsl), { HTTPS_PROXY: 'http://proxy.example.com:8080' })

  // The desktop clears the entry: the distribution's environment goes with it.
  const cleared = { ...desktop, hosts: { 'wsl:Ubuntu': emptyExecutionHostSettings() } }
  const after = applyAgentLaunchSettingsPatch(
    wsl,
    personLaunchSettingsPatch(wsl, personSettingsFor(sources(cleared), 'wsl:Ubuntu')),
  )
  assert.deepEqual(machineLaunchEnvOf(after), {})
  assert.equal(after.cliRuntimes['claude-code']?.command, '')

  // Nothing chosen for dictation on the desktop returns the server's to its defaults.
  const quiet = { ...desktop }
  delete quiet.speech
  const reset = applyAgentLaunchSettingsPatch(
    ssh,
    personLaunchSettingsPatch(ssh, personSettingsFor(sources(quiet), 'ssh:build-box')),
  )
  assert.deepEqual(reset.speech, { provider: null, polish: null, language: null, dictionary: [] })
})

test('a server takes the desktop’s permission defaults in place of its own', () => {
  const desktop = normalizeAgentLaunchSettings({
    lastAgentSpawnPermissionPreset: 'manual',
    cliPermissionPresets: { codex: 'bypass', 'claude-code': 'auto' },
    cliPermissionModes: { 'claude-code': 'acceptEdits' },
  })
  const server = normalizeAgentLaunchSettings({
    lastAgentSpawnPermissionPreset: 'bypass',
    cliPermissionPresets: { gemini: 'bypass', 'claude-code': 'manual' },
    cliPermissionModes: { gemini: 'yolo' },
  })
  const pushed = personSettingsFor(sources(desktop), 'wsl:Ubuntu')
  const taken = applyAgentLaunchSettingsPatch(server, personLaunchSettingsPatch(server, pushed))
  assert.equal(taken.lastAgentSpawnPermissionPreset, 'manual')
  assert.deepEqual(taken.cliPermissionPresets, { codex: 'bypass', 'claude-code': 'auto' })
  assert.deepEqual(taken.cliPermissionModes, { 'claude-code': 'acceptEdits' })

  // A desktop older than these fields leaves the server's own as they are.
  const {
    lastAgentSpawnPermissionPreset: _a,
    cliPermissionPresets: _b,
    cliPermissionModes: _c,
    ...older
  } = pushed.launch
  const kept = applyAgentLaunchSettingsPatch(
    server,
    personLaunchSettingsPatch(server, { ...pushed, launch: older as PersonSettings['launch'] }),
  )
  assert.equal(kept.lastAgentSpawnPermissionPreset, 'bypass')
  assert.deepEqual(kept.cliPermissionPresets, server.cliPermissionPresets)
  assert.deepEqual(kept.cliPermissionModes, server.cliPermissionModes)
})
