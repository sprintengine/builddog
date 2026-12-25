import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { STUDIO_EXTENSION_FRAMES_CAPABILITY, type StudioScope } from '../../../../packages/studio-protocol/src/public'
import { closeEnvironmentStudios } from './environmentStudio'
import { fakePairedStudios } from './environmentStudio.double'
import { holdMachineFrameStudio } from './extensionFrameStudio'

// A frame of another machine's extension, drawn in a desktop window: its
// document, its host calls and its pushes all go to that machine over the
// window's own connection there, so that machine holds each call to that
// connection's grant, and a custom editor saves only when that grant writes.

const MACHINE = { route: 'ssh:build-box', name: 'build-box' }
const api = {} as object
;(globalThis as { window?: unknown }).window = { api }
afterEach(() => closeEnvironmentStudios(api as never))

const DOCUMENT = { url: 'studio-ext://frame/abc', html: '<p>bell</p>' }

function machine(options: { frames?: boolean; scopes?: StudioScope[] } = {}) {
  return fakePairedStudios(
    api,
    {
      'extension.frame': () => DOCUMENT,
      'extension.call': (params) => ({ ok: true, value: { heard: params.method } }),
    },
    {
      capabilities: options.frames === false ? [] : [STUDIO_EXTENSION_FRAMES_CAPABILITY],
      ...(options.scopes ? { scopes: options.scopes } : {}),
    },
  )
}

test('a frame of another machine’s extension is built, called and pushed to there', async () => {
  const double = machine({ scopes: ['files:read', 'files:write', 'extensions:read', 'extensions:operate'] })
  const studio = holdMachineFrameStudio(MACHINE)
  const heard: unknown[] = []
  const stop = studio.onEvents('local.bell', (event) => heard.push(event))
  try {
    const request = { moduleId: 'local.bell', point: 'door', id: 'door' } as never
    assert.deepEqual(await studio.frame(request), DOCUMENT)
    const answer = await studio.call({ moduleId: 'local.bell', method: 'worker.operate', params: {} } as never)
    assert.deepEqual(answer, { ok: true, value: { heard: 'worker.operate' } })
    const call = double.calls.find((entry) => entry.method === 'extension.call')
    assert.equal(call?.connectionId, 'ssh:build-box')
    assert.equal(typeof call?.params.commandId, 'string')
    assert.deepEqual(
      double.calls.find((entry) => entry.method === 'extension.frame')?.params,
      request as unknown as Record<string, unknown>,
    )
    double.push('extension.events', { moduleId: 'local.bell', event: 'rang', payload: {} })
    assert.deepEqual(heard, [{ moduleId: 'local.bell', event: 'rang', payload: {} }])
    assert.equal(await studio.canWriteFiles(), true)
  } finally {
    stop()
    studio.release()
  }
})

test('a connection there that only reads draws the frame and does not save', async () => {
  machine({ scopes: ['files:read', 'extensions:read'] })
  const studio = holdMachineFrameStudio(MACHINE)
  try {
    assert.deepEqual(await studio.frame({ moduleId: 'local.bell', point: 'door', id: 'door' } as never), DOCUMENT)
    assert.equal(await studio.canWriteFiles(), false)
  } finally {
    studio.release()
  }
})

test('a machine whose BuildDog draws no frames refuses the frame, and a call there answers that it is unavailable', async () => {
  machine({ frames: false })
  const studio = holdMachineFrameStudio(MACHINE)
  try {
    await assert.rejects(studio.frame({ moduleId: 'local.bell', point: 'door', id: 'door' } as never))
    const answer = await studio.call({ moduleId: 'local.bell', method: 'worker.operate', params: {} } as never)
    assert.equal(answer.ok, false)
    assert.equal(!answer.ok && answer.code, 'unavailable')
  } finally {
    studio.release()
  }
})

test('a frame there reads every setting again once a dropped connection is back', async () => {
  const double = machine()
  const studio = holdMachineFrameStudio(MACHINE)
  const heard: Array<string | null> = []
  const stop = studio.onSettingsChanged((moduleId) => heard.push(moduleId))
  try {
    await studio.client
    double.setState(MACHINE.route, 'reconnecting')
    assert.deepEqual(heard, [])
    double.setState(MACHINE.route, 'open')
    assert.deepEqual(heard, [null])
    double.push('extension.settingsChanged', { moduleId: 'local.bell' })
    assert.deepEqual(heard, [null, 'local.bell'])
  } finally {
    stop()
    studio.release()
  }
})
