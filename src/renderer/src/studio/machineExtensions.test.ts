import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { STUDIO_EXTENSION_HOST_CAPABILITY } from '../../../../packages/studio-protocol/src/public'
import { fakePairedStudios } from './environmentStudio.double'
import { closeEnvironmentStudios } from './environmentStudio'
import { holdMachineExtensions } from './machineExtensions'

// Another machine's extensions, over the window's connection to it. What the
// window may do there follows that connection's grant: the owner's changes
// what runs, any other only reads. A change there, or a connection that opens
// again, is heard.

const MACHINE = { route: 'ssh:build-box', name: 'build-box' }
const api = {} as object
;(globalThis as { window?: unknown }).window = { api }
afterEach(() => closeEnvironmentStudios(api as never))

const LISTED = { machine: 'build-box', modules: [], rejected: [] }

function studio(owner: boolean) {
  return fakePairedStudios(
    api,
    {
      'extension.installed': () => LISTED,
      'extension.list': () => ({
        modules: [
          { id: 'local.tasks', enabled: true },
          { id: 'local.notes', enabled: false },
        ],
      }),
      'extension.approve': () => ({ ok: true }),
    },
    { capabilities: [STUDIO_EXTENSION_HOST_CAPABILITY], owner },
  )
}

test('the owner’s connection to a machine lists its extensions and approves there', async () => {
  const double = studio(true)
  const machine = holdMachineExtensions(MACHINE)
  try {
    assert.deepEqual(await machine.installed(), LISTED)
    assert.deepEqual(await machine.switches(), { 'local.tasks': true, 'local.notes': false })
    assert.equal(await machine.manages(), true)
    assert.equal((await machine.lifecycle.approve('local.tasks', 'sha256-abc')).ok, true)
    assert.deepEqual(
      double.writes().filter((call) => call.method === 'extension.approve'),
      [
        {
          connectionId: 'ssh:build-box',
          method: 'extension.approve',
          params: { moduleId: 'local.tasks', fingerprint: 'sha256-abc' },
        },
      ],
    )
  } finally {
    machine.release()
  }
})

test('a connection whose grant is not the owner’s reads the extensions and changes nothing', async () => {
  studio(false)
  const machine = holdMachineExtensions(MACHINE)
  try {
    assert.deepEqual(await machine.installed(), LISTED)
    assert.equal(await machine.manages(), false)
  } finally {
    machine.release()
  }
})

test('a change on the machine, and its connection opening again, are heard', async () => {
  const double = studio(true)
  const machine = holdMachineExtensions(MACHINE)
  let heard = 0
  const stop = machine.onChanged(() => (heard += 1))
  try {
    await machine.installed()
    double.push('extension.changed', {})
    assert.equal(heard, 1)
    double.setState(MACHINE.route, 'reconnecting')
    double.setState(MACHINE.route, 'open')
    assert.equal(heard, 2)
    stop()
    double.push('extension.changed', {})
    assert.equal(heard, 2)
  } finally {
    machine.release()
  }
})

test('a machine whose BuildDog runs no extensions says so in words', async () => {
  fakePairedStudios(api, {}, { capabilities: [], owner: true })
  const machine = holdMachineExtensions(MACHINE)
  try {
    await assert.rejects(machine.installed(), /BuildDog on build-box does not run extensions/u)
  } finally {
    machine.release()
  }
})
