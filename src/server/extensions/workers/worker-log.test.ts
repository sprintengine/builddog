import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, test, vi } from 'vitest'

import { createWorkerLog, flushWorkerLogs } from './worker-log'

// Every synchronous call into `node:fs` is counted, and an append can be held
// back as a slow disk would hold it.
const fsSpy = vi.hoisted(() => ({ syncCalls: 0, hold: null as Promise<void> | null }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const counted = Object.fromEntries(
    Object.entries(actual).map(([name, value]) => [
      name,
      typeof value === 'function' && name.endsWith('Sync')
        ? (...args: unknown[]) => {
            fsSpy.syncCalls++
            return (value as (...args: unknown[]) => unknown)(...args)
          }
        : value,
    ]),
  )
  return { ...counted, default: counted }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const appendFile: typeof actual.appendFile = async (...args) => {
    if (fsSpy.hold) await fsSpy.hold
    return actual.appendFile(...args)
  }
  return { ...actual, appendFile, default: { ...actual, appendFile } }
})

let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worker-log-'))
  fsSpy.syncCalls = 0
  fsSpy.hold = null
})

afterEach(async () => {
  fsSpy.hold = null
  await flushWorkerLogs()
})

function lines(path: string): string[] {
  return readFileSync(path, 'utf8').trimEnd().split('\n')
}

test('a thousand lines make no synchronous file call, and each is written as a timestamped line', async () => {
  const log = createWorkerLog(join(dir, 'logs'), 'local.chatty')
  fsSpy.syncCalls = 0
  for (let index = 0; index < 1000; index++) log(`[stdout] line ${index}`)
  await flushWorkerLogs()
  assert.equal(fsSpy.syncCalls, 0)
  const written = lines(join(dir, 'logs', 'local.chatty.log'))
  assert.equal(written.length, 1000)
  assert.match(written[0]!, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[stdout\] line 0$/u)
})

test('a burst keeps its order, across ticks and across two logs of one extension', async () => {
  const first = createWorkerLog(dir, 'local.burst')
  const second = createWorkerLog(dir, 'local.burst')
  for (let tick = 0; tick < 20; tick++) {
    for (let index = 0; index < 250; index++) (index % 2 ? second : first)(`${tick * 250 + index}`)
    await new Promise((resolve) => setImmediate(resolve))
  }
  await flushWorkerLogs()
  const numbers = lines(join(dir, 'local.burst.log')).map((line) => Number(line.split(' ')[1]))
  assert.deepEqual(
    numbers,
    Array.from({ length: 5000 }, (_, index) => index),
  )
})

test('a log over its megabyte moves to .old.log and a fresh one begins', async () => {
  const path = join(dir, 'local.big.log')
  writeFileSync(path, 'x'.repeat(1024 * 1024 - 10))
  const log = createWorkerLog(dir, 'local.big')
  log('the line that does not fit')
  await flushWorkerLogs()
  assert.equal(readFileSync(join(dir, 'local.big.old.log'), 'utf8').length, 1024 * 1024 - 10)
  assert.match(readFileSync(path, 'utf8'), /^\S+ the line that does not fit\n$/u)
})

test('a burst that crosses the megabyte rotates in the middle and loses no line', async () => {
  const log = createWorkerLog(dir, 'local.wide')
  const filler = 'y'.repeat(1000)
  // In chunks, as a worker's output arrives, each well under what may wait.
  // Each chunk is written before the next arrives, so that a busy disk cannot
  // make the queue pass its cap and drop lines. The third chunk crosses the
  // megabyte.
  for (let index = 0; index < 1500; index++) {
    log(`${index} ${filler}`)
    if (index % 400 === 399) await flushWorkerLogs()
  }
  await flushWorkerLogs()
  const old = lines(join(dir, 'local.wide.old.log'))
  const current = lines(join(dir, 'local.wide.log'))
  assert.ok(readFileSync(join(dir, 'local.wide.old.log')).length <= 1024 * 1024)
  assert.deepEqual(
    [...old, ...current].map((line) => Number(line.split(' ')[1])),
    Array.from({ length: 1500 }, (_, index) => index),
  )
})

test('a log that cannot be written neither throws nor rejects', async () => {
  const blocked = join(dir, 'a-file')
  writeFileSync(blocked, '')
  const rejections: unknown[] = []
  const onRejection = (reason: unknown) => rejections.push(reason)
  process.on('unhandledRejection', onRejection)
  try {
    const log = createWorkerLog(join(blocked, 'logs'), 'local.nowhere')
    assert.doesNotThrow(() => log('a line with nowhere to go'))
    await flushWorkerLogs()
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    process.off('unhandledRejection', onRejection)
  }
  assert.deepEqual(rejections, [])
  assert.equal(existsSync(join(blocked, 'logs')), false)
})

test('a very slow disk holds at most a megabyte, and the log says how many lines it dropped', async () => {
  mkdirSync(join(dir, 'slow'))
  let release = () => {}
  fsSpy.hold = new Promise<void>((resolve) => (release = resolve))
  const log = createWorkerLog(join(dir, 'slow'), 'local.slow')
  const filler = 'z'.repeat(70)
  // About three megabytes, over many ticks, while the disk answers nothing.
  for (let tick = 0; tick < 30; tick++) {
    for (let index = 0; index < 1000; index++) log(`${tick * 1000 + index} ${filler}`)
    await new Promise((resolve) => setImmediate(resolve))
  }
  fsSpy.hold = null
  release()
  await flushWorkerLogs()
  log('after the disk caught up')
  await flushWorkerLogs()
  const old = join(dir, 'slow', 'local.slow.old.log')
  const written =
    (existsSync(old) ? readFileSync(old, 'utf8') : '') + readFileSync(join(dir, 'slow', 'local.slow.log'), 'utf8')
  const kept = written.trimEnd().split('\n')
  // What was on its way to the disk when it stalled, and at most a megabyte queued behind it.
  assert.ok(written.length <= 2 * 1024 * 1024 + 200, `${written.length} bytes`)
  const numbered = kept.slice(0, -2).map((line) => Number(line.split(' ')[1]))
  assert.deepEqual(
    numbered,
    Array.from({ length: numbered.length }, (_, index) => index),
    'the lines that were kept are the first ones, in order',
  )
  const dropped = 30_000 - numbered.length
  assert.ok(dropped > 0)
  assert.match(
    kept.at(-2)!,
    new RegExp(`\\[studio\\] ${dropped} lines were not written because the disk was slow$`, 'u'),
  )
  assert.match(kept.at(-1)!, /after the disk caught up$/u)
})
