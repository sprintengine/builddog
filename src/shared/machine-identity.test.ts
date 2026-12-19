import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  MACHINE_COLOURS,
  MACHINE_NAME_MAX_LENGTH,
  chosenMachineName,
  defaultMachineColour,
  defaultMachineKind,
  machineIdOf,
  machineNameIdOf,
  machineNameOf,
  normalizeMachineMarkSetting,
  normalizeMachineMarkSettings,
  normalizeMachineName,
  resolveMachineIdentity,
} from './machine-identity'
import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  normalizeAgentLaunchSettings,
  normalizeAgentLaunchSettingsPatch,
} from './launch-settings'

test('this machine has no identity, so no surface marks it', () => {
  assert.equal(machineIdOf({ kind: 'local' }), null)
  assert.equal(resolveMachineIdentity({ kind: 'local' }, {}), null)
  assert.equal(resolveMachineIdentity({ kind: 'wsl', hostId: 'local' }, {}), null, 'nor its host id')
})

test('the default kind comes from what the machine is', () => {
  assert.equal(defaultMachineKind({ kind: 'wsl', hostId: 'wsl:Ubuntu' }), 'wsl')
  assert.equal(defaultMachineKind({ kind: 'ssh', host: 'build-box' }), 'server')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'mac-mini' }), 'mini')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'dev-macbook-air' }), 'laptop')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'Dev-MacBook-Pro' }), 'laptop', '"book" beats "pro"')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'build-box' }), 'desktop', 'any other paired machine')
})

test('the default colour is a hash of the stable id, one of the seven hues, the same wherever it is seen', () => {
  const ids = ['wsl:Ubuntu', 'ssh:build-box', 'tailnet:mac-mini', 'tailnet:dev-macbook-air']
  for (const id of ids) {
    const colour = defaultMachineColour(id)
    assert.ok(MACHINE_COLOURS.slice(0, 7).includes(colour), `${id} lands on a hue, never the neutral`)
    assert.equal(defaultMachineColour(id), colour, 'and lands there every time')
  }
  // Not from list order: the same machines in any order wear the same colours.
  const forward = ids.map(defaultMachineColour)
  const backward = [...ids].reverse().map(defaultMachineColour).reverse()
  assert.deepEqual(forward, backward)
  // The id every device agrees on: a paired machine by its short host name.
  assert.equal(machineIdOf({ kind: 'paired', name: 'Mac-Mini.example.ts.net.' }), 'tailnet:mac-mini')
  assert.equal(
    resolveMachineIdentity({ kind: 'paired', name: 'mac-mini.example.ts.net' }, {})?.colour,
    resolveMachineIdentity({ kind: 'paired', name: 'mac-mini' }, {})?.colour,
    'two devices that spell the host differently show one colour',
  )
  assert.equal(machineIdOf({ kind: 'ssh', host: 'Build-Box' }), 'ssh:build-box')
})

test('an override wins, field by field, and says it was set by the person', () => {
  const machine = { kind: 'ssh', host: 'build-box' } as const
  const plain = resolveMachineIdentity(machine, {})!
  assert.equal(plain.overridden, false)
  const tower = resolveMachineIdentity(machine, { 'ssh:build-box': { kind: 'tower' } })!
  assert.equal(tower.kind, 'tower')
  assert.equal(tower.colour, plain.colour, 'the colour stays the default')
  assert.equal(tower.overridden, true)
  const neutral = resolveMachineIdentity(machine, { 'ssh:build-box': { colour: 'neutral' } })!
  assert.equal(neutral.colour, 'neutral', 'the neutral is a choice a person can make')
  assert.deepEqual(
    normalizeMachineMarkSettings({ a: { kind: 'phone' }, b: { kind: 'board', colour: 'pink' }, c: 'x' }),
    { b: { kind: 'board' } },
    'an unknown kind or colour is dropped, and an empty mark is none',
  )
})

test('overrides persist in the launch settings, per machine, the way host settings do', () => {
  const patch = normalizeAgentLaunchSettingsPatch({
    machineMarks: { 'wsl:Ubuntu': { kind: 'server', colour: 'teal' }, 'ssh:build-box': null },
  })
  const written = applyAgentLaunchSettingsPatch(
    { ...emptyAgentLaunchSettings(), machineMarks: { 'ssh:build-box': { colour: 'red' } } },
    patch,
  )
  assert.deepEqual(written.machineMarks, { 'wsl:Ubuntu': { kind: 'server', colour: 'teal' } }, 'set, and forgotten')
  // Read back from disk, the record carries them.
  const reread = normalizeAgentLaunchSettings(JSON.parse(JSON.stringify(written)))
  assert.deepEqual(reread.machineMarks, written.machineMarks)
  assert.equal(resolveMachineIdentity({ kind: 'wsl', hostId: 'wsl:Ubuntu' }, reread.machineMarks)?.kind, 'server')
})

test('a paired machine known only by its tailnet address keeps the whole address as its id', () => {
  // Pairing falls back to the endpoint's address when Tailscale names no host,
  // and every tailnet IPv4 address starts `100.`: a first label would give all
  // of them one id, one colour, and one override.
  assert.equal(machineIdOf({ kind: 'paired', name: '100.101.102.103' }), 'tailnet:100.101.102.103')
  assert.notEqual(
    machineIdOf({ kind: 'paired', name: '100.101.102.103' }),
    machineIdOf({ kind: 'paired', name: '100.64.0.7' }),
  )
  // A typed name with a full stop in it is a name, not a host to shorten.
  assert.equal(machineIdOf({ kind: 'paired', name: "Dev's MacBook Air. Studio" }), "tailnet:dev's macbook air. studio")
  assert.equal(machineIdOf({ kind: 'paired', name: 'mac-mini.example.ts.net.' }), 'tailnet:mac-mini')
})

test('an SSH machine is keyed by its host, not by the user or port typed in front of it', () => {
  const resolved = machineIdOf({ kind: 'ssh', host: 'build-box' })
  assert.equal(machineIdOf({ kind: 'ssh', host: 'dev@build-box' }), resolved, 'the user is not the machine')
  assert.equal(machineIdOf({ kind: 'ssh', host: 'dev@Build-Box.' }), resolved)
  // Two machines behind one host are told apart by a port that is not 22.
  assert.equal(machineIdOf({ kind: 'ssh', host: 'build-box', port: 22 }), resolved)
  assert.equal(machineIdOf({ kind: 'ssh', host: 'build-box', port: 2222 }), 'ssh:build-box:2222')
  assert.equal(machineIdOf({ kind: 'ssh', host: 'dev@build-box:2222' }), 'ssh:build-box:2222')
  assert.notEqual(
    machineIdOf({ kind: 'ssh', host: 'localhost', port: 2222 }),
    machineIdOf({ kind: 'ssh', host: 'localhost', port: 2223 }),
  )
})

test('the default kind reads whole words of the host name, so a near miss does not look silly', () => {
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'mac-pro' }), 'tower', 'a Mac Pro is a tower')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'macro-runner' }), 'desktop', '"macro" is not a Mac')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'ubuntu-studio' }), 'desktop', '"studio" alone is not a Mac')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'mac-studio' }), 'mini')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'devs-imac' }), 'desktop')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'MacBookPro' }), 'laptop')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'minipc' }), 'mini')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'mac-mini' }), 'mini')
  assert.equal(defaultMachineKind({ kind: 'paired', name: 'dev-macbook-air' }), 'laptop')
  assert.equal(defaultMachineKind({ kind: 'paired', name: '100.64.0.7' }), 'desktop')
})

test('a chosen name is kept trimmed, on one line and no longer than the maximum, and an empty one is none', () => {
  assert.equal(normalizeMachineName('  Office  Mac \n'), 'Office Mac')
  assert.equal(normalizeMachineName('   '), null)
  assert.equal(normalizeMachineName(7), null)
  assert.equal(normalizeMachineName('x'.repeat(60))?.length, MACHINE_NAME_MAX_LENGTH)
  assert.deepEqual(
    normalizeMachineMarkSetting({ name: ' Office Mac ' }),
    { name: 'Office Mac' },
    'a name alone is an override',
  )
  assert.deepEqual(
    normalizeMachineMarkSetting({ kind: 'mini', name: '' }),
    { kind: 'mini' },
    'an empty name is dropped',
  )
  assert.equal(normalizeMachineMarkSetting({ name: '  ' }), null)
  // A settings file from before machines had names reads as it did.
  assert.deepEqual(normalizeMachineMarkSetting({ kind: 'tower', colour: 'red' }), { kind: 'tower', colour: 'red' })
})

test('one place decides what a machine is called: the chosen name, else its own', () => {
  const machine = { kind: 'paired', name: 'mac-mini.tail1234.ts.net' } as const
  const marks = { 'tailnet:mac-mini': { name: 'Office Mac' } }
  const named = resolveMachineIdentity(machine, marks)!
  assert.equal(named.name, 'Office Mac')
  assert.equal(named.overridden, false, 'a name is not a kind or a colour')
  assert.equal(machineNameOf(named, 'mac-mini'), 'Office Mac')
  assert.equal(resolveMachineIdentity(machine, {})!.name, null)
  assert.equal(machineNameOf(resolveMachineIdentity(machine, {}), 'mac-mini'), 'mac-mini')
  // The short host name is the key, so the same machine by its bare name has the same name.
  assert.equal(resolveMachineIdentity({ kind: 'paired', name: 'mac-mini' }, marks)!.name, 'Office Mac')
  // This machine has no identity, so nothing renames it.
  assert.equal(
    machineNameOf(resolveMachineIdentity({ kind: 'local' }, { local: { name: 'Mine' } }), 'build-box'),
    'build-box',
  )
  // An SSH machine, a WSL distribution and a container are named the same way.
  assert.equal(
    resolveMachineIdentity({ kind: 'ssh', host: 'build-box' }, { 'ssh:build-box': { name: 'CI' } })!.name,
    'CI',
  )
  assert.equal(
    resolveMachineIdentity({ kind: 'wsl', hostId: 'wsl:Ubuntu' }, { 'wsl:Ubuntu': { name: 'Linux' } })!.name,
    'Linux',
  )
})

test('this machine can be named although no surface marks it', () => {
  assert.equal(chosenMachineName({ kind: 'local' }, { local: { name: 'Studio Mac' } }), 'Studio Mac')
  assert.equal(chosenMachineName({ kind: 'local' }, {}), null)
})

test('a place that a paired desktop carries wears its mark and never its name', () => {
  const marks = { 'tailnet:build-box': { name: 'Windows PC', colour: 'red' as const } }
  const carried = { kind: 'paired' as const, name: 'build-box', carried: true as const }
  const identity = resolveMachineIdentity(carried, marks)!
  assert.equal(identity.colour, 'red')
  assert.equal(machineNameOf(identity, 'WSL: Ubuntu'), 'WSL: Ubuntu')
  assert.equal(machineNameIdOf(carried), null, 'so a rename here never renames the desktop')
})

test('a chosen name persists in the launch settings beside the kind and the colour', () => {
  const patch = normalizeAgentLaunchSettingsPatch({ machineMarks: { 'tailnet:mac-mini': { name: ' Office Mac ' } } })
  const written = applyAgentLaunchSettingsPatch(emptyAgentLaunchSettings(), patch)
  assert.deepEqual(written.machineMarks, { 'tailnet:mac-mini': { name: 'Office Mac' } })
  const reread = normalizeAgentLaunchSettings(JSON.parse(JSON.stringify(written)))
  assert.deepEqual(reread.machineMarks, written.machineMarks)
})
