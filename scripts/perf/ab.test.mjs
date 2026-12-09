import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'

import { measureRounds, parseArgs, SUITES, warmUp } from './ab.mjs'

// Stands in for a launch: it records the call and writes a metrics file whose
// value says which call it was, so that a test can tell the samples apart.
function standIn() {
  const calls = []
  const run = async (suite, checkout, runs, file) => {
    calls.push({ suite, checkout, runs })
    const metrics = { [`${suite}.value_ms`]: { value: calls.length, unit: 'ms' } }
    writeFileSync(file, JSON.stringify({ schema: 1, commit: null, metrics }))
    return { code: 0, output: '' }
  }
  return { calls, run }
}

function sides() {
  return {
    A: { checkout: '/checkouts/a', samples: {}, units: {}, loads: [] },
    B: { checkout: '/checkouts/b', samples: {}, units: {}, loads: [] },
  }
}

test('the default is four rounds of three launches over both suites', () => {
  const args = parseArgs(['a', 'b'])
  assert.equal(args.rounds, 4)
  assert.equal(args.runs, 3)
  assert.deepEqual(args.suite, ['startup', 'typeable'])
})

test('each suite is asked for the shared metrics file with its own option', () => {
  assert.deepEqual(SUITES.startup.args(3, 'out.json'), ['--runs', '3', '--metrics', 'out.json'])
  assert.deepEqual(SUITES.typeable.args(3, 'out.json'), ['--runs', '3', '--json', 'out.json'])
})

test('the warm-up launches every suite once on each side and keeps no sample', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const { calls, run } = standIn()
  const measured = sides()
  const args = parseArgs(['a', 'b', '--suite', 'startup,typeable'])
  await warmUp(args, measured, mkdtempSync(join(tmpdir(), 'ab-')), run)
  assert.deepEqual(calls, [
    { suite: 'startup', checkout: '/checkouts/a', runs: 1 },
    { suite: 'typeable', checkout: '/checkouts/a', runs: 1 },
    { suite: 'startup', checkout: '/checkouts/b', runs: 1 },
    { suite: 'typeable', checkout: '/checkouts/b', runs: 1 },
  ])
  assert.deepEqual(measured.A.samples, {})
  assert.deepEqual(measured.B.samples, {})
})

test('the rounds alternate which side goes first and keep one sample for each round', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const { calls, run } = standIn()
  const measured = sides()
  const args = parseArgs(['a', 'b', '--suite', 'startup'])
  await measureRounds(args, measured, mkdtempSync(join(tmpdir(), 'ab-')), run)
  assert.deepEqual(
    calls.map((call) => call.checkout.at(-1)),
    ['a', 'b', 'b', 'a', 'a', 'b', 'b', 'a'],
  )
  assert.ok(calls.every((call) => call.runs === 3))
  assert.deepEqual(measured.A.samples, { 'startup.value_ms': [1, 4, 5, 8] })
  assert.deepEqual(measured.B.samples, { 'startup.value_ms': [2, 3, 6, 7] })
})
