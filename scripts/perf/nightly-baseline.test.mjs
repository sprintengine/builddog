import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chooseBaseline } from './nightly-baseline.mjs'

const TONIGHT = 'd'.repeat(40)
const launch = [{ name: 'launch.renderer.eager_bytes', value: 5, unit: 'bytes' }]
const memory = { idleSeconds: 90, rows: [{ name: 'memory.gpu_mb', value: 97, unit: 'mb' }] }
const good = { status: 'clean', counts: launch, memory }

/** `nights` is newest first: a commit, and the figures that its run kept. */
function choose(nights, { gone = [] } = {}) {
  return chooseBaseline({
    tonight: TONIGHT,
    runs: nights.map(([sha], index) => ({ id: String(index), sha })),
    figuresOf: (run) => nights[Number(run.id)][1],
    inHistory: (sha) => !gone.includes(sha),
  })
}

test('a run that failed because its comparison broke is still the next baseline', () => {
  const broken = { ...good, status: 'incomplete', problems: ['The timings are missing: a.json was not written.'] }
  assert.deepEqual(
    choose([
      ['new', broken],
      ['old', good],
    ]),
    { lastNight: 'new', skipTimings: '' },
  )
})

test('a run whose app did not build, did not start or left no figures is passed over', () => {
  const chosen = choose([
    ['no-artifact', null],
    ['no-build', { counts: [], memory: null }],
    ['no-start', { counts: launch, memory: null }],
    ['good', good],
  ])
  assert.equal(chosen.lastNight, 'good')
})

test('a commit that has left main is passed over', () => {
  const chosen = choose(
    [
      ['rewritten', good],
      ['kept', good],
    ],
    { gone: ['rewritten'] },
  )
  assert.equal(chosen.lastNight, 'kept')
})

test('with no run that measured, the timings are skipped and the reason says so', () => {
  const chosen = choose([['no-build', { counts: [], memory: null }]])
  assert.equal(chosen.lastNight, '')
  assert.match(chosen.skipTimings, /no earlier nightly run measured/)
})

test('the same commit again is not compared with itself', () => {
  const chosen = choose([[TONIGHT, good]])
  assert.equal(chosen.lastNight, TONIGHT)
  assert.match(chosen.skipTimings, /same commit/)
})
