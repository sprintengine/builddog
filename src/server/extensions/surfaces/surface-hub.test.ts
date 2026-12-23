import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_SURFACE_LIMITS, type StudioSurfacePush } from '../../../../packages/studio-protocol/src/surfaces'
import { ownerInvoker } from '../../../main/module-host/extension-invocation'
import type { WorkerSurfaceCall } from '../workers/worker-manager'
import { createSurfacePanelHub, type SurfaceSubscriber, type SurfaceWorkerPort } from './surface-hub'

const invokers = () => ({ surface: { clientId: 'owner', grants: [] }, extension: ownerInvoker() })
const snapshot = JSON.stringify({ surface: 'tasks', revision: 1, appliedEdit: 0, messages: [{ createSurface: {} }] })

type Backlog = ReturnType<SurfaceSubscriber['backlog']>

function harness(
  standing: 'absent' | 'undeclared' | 'declared' = 'declared',
  workspaces?: string[],
  drawsOwnPage?: (extensionId: string, panelId: string) => boolean,
) {
  const calls: WorkerSurfaceCall[] = []
  const left: string[] = []
  let failNext: Error | null = null
  // While set, an action waits in the worker until the test lets it be answered.
  let holding = false
  const held: Array<() => void> = []
  let clock = 0
  const timers: Array<{ at: number; run: () => void; cancelled: boolean }> = []
  const port: SurfaceWorkerPort = {
    surfaceStanding: () => standing,
    surfaceCall: async (_extension, call) => {
      calls.push(call)
      if (failNext) {
        const error = failNext
        failNext = null
        throw error
      }
      if (holding && call.kind === 'surface-receive') await new Promise<void>((resolve) => held.push(resolve))
    },
    surfaceLeave: (_extension, _panel, viewer) => void left.push(viewer),
  }
  const hub = createSurfacePanelHub({
    workers: () => port,
    now: () => clock,
    setTimer: (run, ms) => {
      const timer = { at: clock + ms, run, cancelled: false }
      timers.push(timer)
      return () => {
        timer.cancelled = true
      }
    },
    ...(workspaces ? { workspaceExists: (id: string) => workspaces.includes(id) } : {}),
    ...(drawsOwnPage ? { drawsOwnPage } : {}),
  })
  const subscriber = (connectionId = 'c1', workspaceId: string | null = null) => {
    const pushed: StudioSurfacePush[] = []
    let dropped = 0
    let who: ReturnType<SurfaceSubscriber['invokers']> = invokers()
    const backlog: Backlog = {
      frames: 0,
      bytes: 0,
      connection: { frames: 0, bytes: 0, maxFrames: 1024, maxBytes: 4 * 1024 * 1024 },
    }
    const made: SurfaceSubscriber = {
      connectionId,
      params: { extensionId: 'acme.tasks', panelId: 'tasks', workspaceId },
      invokers: () => who,
      push: (payload) => void pushed.push(payload),
      backlog: () => structuredClone(backlog),
      dropBacklog: () => void (dropped += 1),
    }
    return {
      made,
      pushed,
      backlog,
      dropped: () => dropped,
      /** The connection's grant changes, or goes (null). */
      becomes: (next: ReturnType<SurfaceSubscriber['invokers']>) => void (who = next),
    }
  }
  return {
    hub,
    calls,
    left,
    subscriber,
    fail: (error: Error) => void (failNext = error),
    hold: () => void (holding = true),
    /** Answer the oldest action that waits in the worker. */
    answer: async () => {
      held.shift()?.()
      await settle()
    },
    advance: (ms: number) => {
      clock += ms
      for (const timer of [...timers])
        if (!timer.cancelled && timer.at <= clock) {
          timer.cancelled = true
          timer.run()
        }
    },
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))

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
  hub.act('c2', viewer!, up)
  hub.act('c1', 'made-up', up)
  assert.equal(calls.filter((call) => call.kind === 'surface-receive').length, 0)
  hub.act('c1', viewer!, up)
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
  hub.act('c1', first!, { surface: 'tasks', edit: 1, revision: 0, message: {} })
  assert.equal(calls.filter((call) => call.kind === 'surface-receive').length, 0)
})

test('a client that falls behind drops what waits and starts again from a fresh snapshot', () => {
  const { hub, calls, left, subscriber } = harness()
  const slow = subscriber('c1')
  slow.backlog.frames = STUDIO_SURFACE_LIMITS.queuedEnvelopes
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
  hub.workers.stopped('acme.tasks', 'Extension "acme.tasks" was switched off, so it stopped.')
  assert.deepEqual(one.pushed, [
    { type: 'unavailable', message: 'Extension "acme.tasks" was switched off, so it stopped.' },
  ])
  assert.equal(hub.workers.viewing('acme.tasks'), true)
  hub.workers.running('acme.tasks')
  assert.equal(subscribed(calls).length, 2)
})

test('a panel that refuses the viewer says why, and one not declared as a surface is not found', async () => {
  const { hub, calls, left, fail, subscriber } = harness()
  fail(new Error('Couldn’t read the tasks.'))
  const one = subscriber()
  hub.open(one.made)
  await settle()
  assert.deepEqual(one.pushed, [{ type: 'unavailable', message: 'Couldn’t read the tasks.' }])
  // A call that failed, a timeout among them, may have left the viewer in the worker: it is told to let it go.
  assert.deepEqual(left, subscribed(calls))
  const undeclared = harness('undeclared')
  const refused = undeclared.hub.open(undeclared.subscriber().made)
  assert.equal(refused.ok ? null : refused.code, 'not_found')
})

test('a panel that draws its own page is refused with a sentence that says only the desktop window shows it', () => {
  // An extension whose panels all draw their own page runs no worker, so it stands absent.
  const ownPage = harness(
    'absent',
    undefined,
    (extensionId, panelId) => extensionId === 'acme.tasks' && panelId === 'tasks',
  )
  const refused = ownPage.hub.open(ownPage.subscriber().made)
  assert.deepEqual(refused.ok ? null : { code: refused.code, message: refused.message }, {
    code: 'not_found',
    message: 'This kind of panel can’t be shown here.',
  })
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

test('a panel is opened only for a workspace that this server has, or for none', () => {
  const { hub, subscriber } = harness('declared', ['workspace-1'])
  assert.equal(hub.open(subscriber('c1', 'workspace-1').made).ok, true)
  assert.equal(hub.open(subscriber('c1', null).made).ok, true)
  const refused = hub.open(subscriber('c1', 'made-up').made)
  assert.equal(refused.ok ? null : refused.code, 'not_found')
})

test('a viewer that ends while the worker subscribes it is let go once the subscribe settles', async () => {
  const { hub, calls, left, subscriber } = harness()
  const opened = hub.open(subscriber().made)
  assert.ok(opened.ok)
  opened.close()
  await settle()
  const [viewer] = subscribed(calls)
  // Once at the close, and again after the worker subscribed it, which may have come after the first.
  assert.deepEqual(left, [viewer, viewer])
})

test('a viewer’s actions reach the worker one at a time, and past the bound it starts again rather than drop one', async () => {
  const { hub, calls, left, subscriber, hold, answer } = harness()
  hold()
  hub.open(subscriber().made)
  await settle()
  const [viewer] = subscribed(calls)
  const up = (edit: number) => ({ surface: 'tasks', edit, revision: 1, message: {} })
  const received = () => calls.filter((call) => call.kind === 'surface-receive').length
  hub.act('c1', viewer!, up(1))
  hub.act('c1', viewer!, up(2))
  assert.equal(received(), 1, 'the second waits for the first to be answered')
  await answer()
  assert.equal(received(), 2)
  // One is with the worker; the bound counts those that wait behind it.
  for (let edit = 3; edit < 3 + STUDIO_SURFACE_LIMITS.waitingActions; edit += 1) hub.act('c1', viewer!, up(edit))
  assert.equal(subscribed(calls).length, 1)
  hub.act('c1', viewer!, up(999))
  assert.deepEqual(left, [viewer])
  assert.equal(subscribed(calls).length, 2, 'a fresh viewer answers them all with its snapshot')
})

test('a panel behind on a full connection is swapped before the connection would resync, and waits for room', () => {
  const { hub, calls, left, subscriber, advance } = harness()
  const one = subscriber()
  hub.open(one.made)
  const [first] = subscribed(calls)
  one.backlog.connection.bytes = 3 * 1024 * 1024
  hub.workers.down('acme.tasks', first!, snapshot)
  assert.deepEqual(left, [first])
  assert.equal(subscribed(calls).length, 1, 'no new viewer while the connection is full')
  const waiting = {
    type: 'unavailable',
    message: 'The panel is waiting for this window to catch up.',
  }
  assert.deepEqual(one.pushed, [waiting], 'the client is told, so that its presses do not go to a dead viewer')
  advance(1_000)
  assert.equal(subscribed(calls).length, 1)
  assert.deepEqual(one.pushed, [waiting], 'told once, not at each look for room')
  one.backlog.connection.bytes = 0
  advance(1_000)
  assert.equal(subscribed(calls).length, 2, 'a new viewer once there is room')
})

test('only the panel’s own closes count toward the restart limit, which lifts when its window has passed', () => {
  const { hub, calls, subscriber, advance } = harness()
  const one = subscriber()
  hub.open(one.made)
  // Swaps for a slow client are not the panel's doing.
  one.backlog.frames = STUDIO_SURFACE_LIMITS.queuedEnvelopes
  for (let swap = 0; swap < 12; swap += 1) hub.workers.down('acme.tasks', subscribed(calls).at(-1)!, snapshot)
  one.backlog.frames = 0
  assert.equal(subscribed(calls).length, 13)
  assert.equal(one.pushed.length, 0)
  for (let close = 0; close < 9; close += 1) hub.workers.closed('acme.tasks', subscribed(calls).at(-1)!)
  assert.equal(one.pushed.at(-1)?.type, 'unavailable', 'the ninth close in a minute stops it')
  const stoppedAt = subscribed(calls).length
  advance(59_000)
  assert.equal(subscribed(calls).length, stoppedAt)
  advance(1_000)
  assert.equal(subscribed(calls).length, stoppedAt + 1, 'it starts again once the window has passed')
})

test('a waiting action acts as the connection is when it reaches the worker, and is dropped once the grant is gone', async () => {
  const { hub, calls, subscriber, hold, answer } = harness()
  hold()
  const one = subscriber()
  hub.open(one.made)
  await settle()
  const [viewer] = subscribed(calls)
  const up = (edit: number) => ({ surface: 'tasks', edit, revision: 1, message: {} })
  const receives = () =>
    calls.filter((call) => call.kind === 'surface-receive') as Array<
      WorkerSurfaceCall & { invoker: { clientId: string } }
    >
  hub.act('c1', viewer!, up(1))
  hub.act('c1', viewer!, up(2))
  hub.act('c1', viewer!, up(3))
  // The grant changes while the second and third wait.
  one.becomes({ surface: { clientId: 'reader', grants: ['extension:read'] }, extension: ownerInvoker() })
  await answer()
  assert.deepEqual(
    receives().map((call) => call.invoker.clientId),
    ['owner', 'reader'],
  )
  // The grant is gone before the third reaches the worker: it is dropped.
  one.becomes(null)
  await answer()
  assert.equal(receives().length, 2)
})

test('the agent that a subscription names reaches the panel, under each viewer that the hub makes for it', () => {
  const { hub, calls, subscriber } = harness()
  const one = subscriber()
  hub.open({ ...one.made, params: { ...one.made.params, agentId: 'agent-1' } })
  hub.workers.closed('acme.tasks', subscribed(calls)[0]!)
  const viewers = calls.flatMap((call) => (call.kind === 'surface-subscribe' ? [call.viewer] : []))
  assert.deepEqual(
    viewers.map((viewer) => viewer.agentId),
    ['agent-1', 'agent-1'],
  )
})

test('a SecretField’s value goes to the secrets of the extension that the viewer views, and never to its worker', async () => {
  const kept: unknown[] = []
  let fails = false
  const calls: WorkerSurfaceCall[] = []
  const logged: string[] = []
  const hub = createSurfacePanelHub({
    workers: () => ({
      surfaceStanding: () => 'declared',
      surfaceCall: async (_extension, call) => void calls.push(call),
      surfaceLeave: () => undefined,
    }),
    keepSecret: async (extensionId, secret) => {
      if (fails) throw new Error(`no: ${secret.value}`)
      kept.push([extensionId, secret])
      return { ok: true }
    },
    log: (message) => logged.push(message),
  })
  hub.open({
    connectionId: 'c1',
    params: { extensionId: 'acme.tasks', panelId: 'tasks', workspaceId: null },
    invokers,
    push: () => undefined,
    backlog: () => ({ frames: 0, bytes: 0, connection: { frames: 0, bytes: 0, maxFrames: 1024, maxBytes: 1024 } }),
    dropBacklog: () => undefined,
  })
  const viewer = (calls[0] as { viewer: { id: string } }).viewer.id
  const secret = { name: 'key', sites: ['https://api.example.com'], value: 'made-up-value-93471' }
  assert.deepEqual(await hub.saveSecret('c1', viewer, secret, ownerInvoker()), { ok: true })
  assert.deepEqual(kept, [['acme.tasks', secret]])
  // Another connection cannot name this one's viewer.
  assert.equal((await hub.saveSecret('c2', viewer, secret, ownerInvoker())).ok, false)
  fails = true
  const failed = await hub.saveSecret('c1', viewer, secret, ownerInvoker())
  assert.equal(failed.ok, false)
  assert.equal(kept.length, 1)
  assert.equal(JSON.stringify([calls, logged, failed]).includes('93471'), false)
})
