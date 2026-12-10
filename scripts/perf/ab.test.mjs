import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'

import { failureLog, failureMessage, measureRounds, parseArgs, SUITES, warmUp } from './ab.mjs'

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

test('a run that wrote its timings and then failed its check is recorded with the words of the check', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const { run } = standIn()
  const failing = async (suite, checkout, runs, file) => {
    await run(suite, checkout, runs, file)
    if (checkout.endsWith('b') && runs === 3) {
      return { code: 1, output: 'run 1\n[measure-time-to-typeable] keystrokes were lost: the composer holds "ref"\n' }
    }
    return { code: 0, output: '' }
  }
  const measured = sides()
  const args = parseArgs(['a', 'b', '--suite', 'typeable', '--rounds', '2'])
  const scratch = mkdtempSync(join(tmpdir(), 'ab-'))
  await warmUp(args, measured, scratch, failing)
  await measureRounds(args, measured, scratch, failing)
  assert.deepEqual(measured.A.failures ?? [], [])
  const log = 'run 1\n[measure-time-to-typeable] keystrokes were lost: the composer holds "ref"'
  assert.deepEqual(measured.B.failures, [
    { round: 1, suite: 'typeable', code: 1, message: 'keystrokes were lost: the composer holds "ref"', log },
    { round: 2, suite: 'typeable', code: 1, message: 'keystrokes were lost: the composer holds "ref"', log },
  ])
  assert.equal(measured.B.samples['typeable.value_ms'].length, 2)
})

// What Node prints when a script's top level throws: the source line, the
// error and its stack, the error's fields, and its own version last.
const THROWN = [
  '[measure-time-to-typeable] wrote /tmp/reports/typeable.json',
  'file:///work/scripts/measure-time-to-typeable.mjs:230',
  '    await page.waitForSelector(REAL_FIELD)',
  '               ^',
  '',
  'TimeoutError: page.waitForSelector: Timeout 30000ms exceeded.',
  'Call log:',
  "  - waiting for locator('#root [data-composer-field] .cm-content') to be visible",
  '    at handoff (file:///work/scripts/measure-time-to-typeable.mjs:230:16)',
  '{',
  "  name: 'TimeoutError'",
  '}',
  '',
  'Node.js v22.23.5',
].join('\n')

test('a script that threw is reported by its error, not by the line that names Node', () => {
  assert.equal(failureMessage(THROWN), 'TimeoutError: page.waitForSelector: Timeout 30000ms exceeded.')
})

test('a check that failed is reported by its own last line', () => {
  const output = '[measure-time-to-typeable] wrote /tmp/t.json\n[measure-time-to-typeable] the box moved\n'
  assert.equal(failureMessage(output), 'the box moved')
})

test('the log of a script that threw starts at its error, so that its stack is kept', () => {
  const log = failureLog(THROWN)
  assert.ok(log.startsWith('TimeoutError: page.waitForSelector'))
  assert.ok(log.includes('at handoff (file:///work/scripts/measure-time-to-typeable.mjs:230:16)'))
})
