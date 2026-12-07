import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_SURFACE_LIMITS, type StudioSurfacePush } from '../../../../packages/studio-protocol/src/surfaces'
import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import type { WorkerSurfaceCall } from '../workers/worker-manager'
import { createSurfacePanelHub, type SurfaceSubscriber, type SurfaceWorkerPort } from './surface-hub'

const invokers = () => ({ surface: { clientId: 'owner', grants: [] }, extension: ownerInvoker() })
const snapshot = JSON.stringify({ surface: 'tasks', revision: 1, appliedEdit: 0, messages: [{ createSurface: {} }] })

function harness(standing: 'absent' | 'undeclared' | 'declared' = 'declared') {
  const calls: WorkerSurfaceCall[] = []
  const left: string[] = []
  let failNext: Error | null = null
  const port: SurfaceWorkerPort = {
    surfaceStanding: () => standing,
    surfaceCall: async (_extension, call) => {
      calls.push(call)
      if (failNext) {
        const error = failNext
        failNext = null
        throw error
      }
    },
    surfaceLeave: (_extension, _panel, viewer) => void left.push(viewer),
  }
  const hub = createSurfacePanelHub({ workers: () => port })
  const subscriber = (connectionId = 'c1', backlog = { frames: 0, bytes: 0 }) => {
    const pushed: StudioSurfacePush[] = []
    let dropped = 0
    const made: SurfaceSubscriber = {
      connectionId,
      params: { extensionId: 'acme.tasks', panelId: 'tasks', workspaceId: null },
      invokers,
      push: (payload) => void pushed.push(payload),
      backlog: () => backlog,
      dropBacklog: () => void (dropped += 1),
    }
    return { made, pushed, dropped: () => dropped }
  }
  return { hub, calls, left, subscriber, fail: (error: Error) => void (failNext = error) }
}

const subscribed = (calls: WorkerSurfaceCall[]) =>
  calls
    .filter((call) => call.kind === 'surface-subscribe')
    .map((call) => (call as { viewer: { id: string } }).viewer.id)

test('a subscription gets a viewer of its own, and what the worker sends it goes out under that viewer', async () => {
  const { hub, calls, subscriber } = harness()
  const one = subscriber()
  assert.equal(hub.open(one.made).ok, true)
  const [viewer] = subscribed(calls)
  hub.workers.down('acme.tasks', viewer!, snapshot)
  assert.deepEqual(one.pushed, [{ type: 'down', viewer, down: JSON.parse(snapshot) }])
  // Another extension, or a viewer the hub never made, reaches no one.
  hub.workers.down('other', viewer!, snapshot)
  hub.workers.down('acme.tasks', 'made-up', snapshot)
  assert.equal(one.pushed.length, 1)
})

test('an action reaches the panel only from the connection whose current viewer it names', () => {
  const { hub, calls, subscriber } = harness()
  hub.open(subscriber().made)
  const [viewer] = subscribed(calls)
  const up = { surface: 'tasks', edit: 1, revision: 1, message: {} }
  hub.act('c2', viewer!, up, invokers())
  hub.act('c1', 'made-up', up, invokers())
  assert.equal(calls.filter((call) => call.kind === 'surface-receive').length, 0)
  hub.act('c1', viewer!, up, invokers())
  assert.equal(calls.filter((call) => call.kind === 'surface-receive').length, 1)
})

test('a viewer that the panel closes is replaced under a new id, and the old id is dead', () => {
  const { hub, calls, subscriber } = harness()
  const one = subscriber()
  hub.open(one.made)
  const [first] = subscribed(calls)
  hub.workers.closed('acme.tasks', first!)
  const [, second] = subscribed(calls)
  assert.ok(second && second !== first)
  hub.workers.down('acme.tasks', first!, snapshot)
  assert.equal(one.pushed.length, 0)
  hub.act('c1', first!, { surface: 'tasks', edit: 1, revision: 0, message: {} }, invokers())
  assert.equal(calls.filter((call) => call.kind === 'surface-receive').length, 0)
})

test('a client that falls behind drops what waits and starts again from a fresh snapshot', () => {
  const { hub, calls, left, subscriber } = harness()
  const slow = subscriber('c1', { frames: STUDIO_SURFACE_LIMITS.queuedEnvelopes, bytes: 0 })
  hub.open(slow.made)
  const [first] = subscribed(calls)
  hub.workers.down('acme.tasks', first!, snapshot)
  assert.equal(slow.pushed.length, 0)
  assert.equal(slow.dropped(), 1)
  assert.deepEqual(left, [first])
  assert.equal(subscribed(calls).length, 2)
})

test('an envelope past the limit, or one that is not an envelope, is refused before it goes out', () => {
  const { hub, calls, subscriber } = harness()
  const one = subscriber()
  hub.open(one.made)
  const [first] = subscribed(calls)
  hub.workers.down('acme.tasks', first!, 'x'.repeat(STUDIO_SURFACE_LIMITS.downBytes + 1))
  assert.equal(one.pushed.at(-1)?.type, 'unavailable')
  hub.workers.running('acme.tasks')
  const [, second] = subscribed(calls)
  hub.workers.down('acme.tasks', second!, JSON.stringify({ surface: 'tasks', revision: -1, appliedEdit: 0 }))
  assert.equal(one.pushed.filter((push) => push.type === 'down').length, 0)
})

test('a worker that stops says why in one sentence, and its viewers subscribe again when it runs', () => {
  const { hub, calls, subscriber } = harness()
  const one = subscriber()
  hub.open(one.made)
  hub.workers.stopped('acme.tasks', 'Extension "acme.tasks" was switched off, so its worker stopped.')
  assert.deepEqual(one.pushed, [
    { type: 'unavailable', message: 'Extension "acme.tasks" was switched off, so its worker stopped.' },
  ])
  assert.equal(hub.workers.viewing('acme.tasks'), true)
  hub.workers.running('acme.tasks')
  assert.equal(subscribed(calls).length, 2)
})

test('a panel that refuses the viewer says why, and one not declared as a surface is not found', async () => {
  const { hub, fail, subscriber } = harness()
  fail(new Error('The tasks could not be read.'))
  const one = subscriber()
  hub.open(one.made)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(one.pushed, [{ type: 'unavailable', message: 'The tasks could not be read.' }])
  const undeclared = harness('undeclared')
  const refused = undeclared.hub.open(undeclared.subscriber().made)
  assert.equal(refused.ok ? null : refused.code, 'not_found')
})

test('a connection and a panel each hold a bounded number of subscriptions', () => {
  const { hub, subscriber } = harness()
  for (let index = 0; index < STUDIO_SURFACE_LIMITS.subscriptionsPerConnection; index += 1)
    assert.equal(hub.open(subscriber('c1').made).ok, true)
  const refused = hub.open(subscriber('c1').made)
  assert.equal(refused.ok ? null : refused.code, 'busy')
  for (
    let index = STUDIO_SURFACE_LIMITS.subscriptionsPerConnection;
    index < STUDIO_SURFACE_LIMITS.viewersPerPanel;
    index += 1
  )
    assert.equal(hub.open(subscriber(`c${index}`).made).ok, true)
  const full = hub.open(subscriber('another').made)
  assert.equal(full.ok ? null : full.code, 'busy')
})

test('closing a subscription lets its viewer go in the worker', () => {
  const { hub, calls, left, subscriber } = harness()
  const opened = hub.open(subscriber().made)
  assert.ok(opened.ok)
  opened.close()
  assert.deepEqual(left, subscribed(calls))
  assert.equal(hub.workers.viewing('acme.tasks'), false)
})
