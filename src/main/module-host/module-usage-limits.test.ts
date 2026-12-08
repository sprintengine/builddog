import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { UsageLimits } from '../../shared/modules/activity-service'
import { createUsageLimitsStore } from '../usage-limits/store'
import { createModuleUsageLimitsRegistry } from './module-usage-limits'

const NOW = Date.parse('2026-12-06T10:00:00Z')
const HOUR = 3_600_000

function setup() {
  let now = NOW
  const store = createUsageLimitsStore({ now: () => now })
  const registry = createModuleUsageLimitsRegistry({ store, now: () => now })
  return { store, registry, at: (next: number) => void (now = next) }
}

test('nothing reported is no snapshot, and an API key never has one', async () => {
  const { store, registry } = setup()
  assert.deepEqual(await registry.get('board'), { snapshots: [] })
  store.noteBilling('codex', 'api')
  assert.deepEqual(await registry.get('board'), { snapshots: [] })
})

test('each snapshot names the runtime id, the plan, and whether the CLI is limited until when', async () => {
  const { store, registry, at } = setup()
  store.noteBilling('claude', 'subscription', 'max')
  store.noteWindows('claude', [
    { id: 'five_hour', label: 'Session (5h)', usedPercent: 100, resetsAt: NOW + HOUR, status: 'rejected' },
    { id: 'seven_day', label: 'Weekly', usedPercent: 40, resetsAt: NOW + 48 * HOUR, status: 'allowed' },
  ])
  store.noteWindows('codex', [{ id: 'codex:primary', label: 'Session (5h)', usedPercent: 12, resetsAt: NOW + HOUR }])
  const limits = await registry.get('board')
  assert.deepEqual(
    limits.snapshots.map((snapshot) => [snapshot.cli, snapshot.plan, snapshot.limited, snapshot.resetsAt]),
    [
      ['claude-code', 'max', true, NOW + HOUR],
      ['codex', undefined, false, null],
    ],
  )
  assert.deepEqual(limits.snapshots[0]!.windows[0], {
    id: 'five_hour',
    label: 'Session (5h)',
    usedPercent: 100,
    resetsAt: NOW + HOUR,
    status: 'rejected',
    observedAt: NOW,
  })
  // Past the reset the store no longer holds the CLI back.
  at(NOW + HOUR + 1)
  assert.equal((await registry.get('board')).snapshots[0]!.limited, false)
})

test('a model window names the family it meters where the source does, and holds back no CLI', async () => {
  const { store, registry } = setup()
  store.noteWindows('claude', [
    { id: 'seven_day_opus', label: 'Weekly · Opus', scope: 'model', usedPercent: 100, resetsAt: NOW + HOUR },
    {
      id: 'seven_day_overage_included',
      label: 'Weekly · Fable',
      model: 'fable',
      scope: 'model',
      usedPercent: 20,
      resetsAt: NOW + HOUR,
    },
  ])
  store.noteWindows('codex', [
    { id: 'spark:primary', label: 'Spark · Session (5h)', scope: 'model', usedPercent: 100, resetsAt: NOW + HOUR },
  ])
  const [claude, codex] = (await registry.get('board')).snapshots
  assert.equal(claude!.limited, false, 'a model window holds back the chats on that model, not the CLI')
  assert.deepEqual(
    claude!.windows.map((window) => [window.id, window.scope, window.model, window.status]),
    [
      ['seven_day_opus', 'model', 'opus', 'rejected'],
      ['seven_day_overage_included', 'model', 'fable', 'allowed'],
    ],
  )
  // Codex names a model bucket by its limit's name alone, which is no model id.
  assert.equal(codex!.windows[0]!.scope, 'model')
  assert.equal(codex!.windows[0]!.model, undefined)
})

test('a turn refused before any reading still holds the CLI back, and a watcher hears it', async () => {
  const { store, registry } = setup()
  const heard: UsageLimits[] = []
  const stop = registry.onChanged('board', (limits) => heard.push(limits))
  store.noteLimitHit({ provider: 'codex', sessionId: 'conv_1', resetsAt: null, windowId: null })
  assert.deepEqual(heard.at(-1), {
    snapshots: [{ cli: 'codex', limited: true, resetsAt: null, windows: [], observedAt: NOW }],
  })
  stop()
  store.noteWindows('claude', [{ id: 'five_hour', usedPercent: 10 }])
  assert.equal(heard.length, 1, 'nothing after the unsubscriber')
})

test('a listener that throws does not stop the others', async () => {
  const { store, registry } = setup()
  const heard: number[] = []
  const quiet = console.error
  console.error = () => undefined
  try {
    registry.onChanged('bad', () => {
      throw new Error('boom')
    })
    registry.onChanged('good', (limits) => heard.push(limits.snapshots.length))
    store.noteWindows('claude', [{ id: 'five_hour', usedPercent: 10 }])
  } finally {
    console.error = quiet
  }
  assert.deepEqual(heard, [1])
})

test('a reading published again with nothing changed but its age tells no listener', async () => {
  const { store, registry, at } = setup()
  store.noteWindows('claude', [{ id: 'five_hour', usedPercent: 10, resetsAt: NOW + HOUR }])
  const heard: UsageLimits[] = []
  let published = 0
  store.onChanged(() => void (published += 1))
  registry.onChanged('board', (limits) => heard.push(limits))
  // The same reading much later: the store publishes it again for its age.
  at(NOW + 2 * HOUR)
  store.noteWindows('claude', [{ id: 'five_hour', usedPercent: 10, resetsAt: NOW + HOUR }])
  assert.equal(published, 1, 'the store did publish it again')
  assert.equal(heard.length, 0, 'only the age moved')
  store.noteWindows('claude', [{ id: 'five_hour', usedPercent: 30, resetsAt: NOW + HOUR }])
  assert.equal(heard.length, 1, 'a reading that moved is told')
  assert.equal(heard[0]!.snapshots[0]!.windows[0]!.usedPercent, 30)
})
