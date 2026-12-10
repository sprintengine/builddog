import assert from 'node:assert/strict'
import { test } from 'vitest'

import { compareFiles, validateMetricsFile } from './compare.mjs'
import { launchEnv } from './launch-env.mjs'
import { memoryFigures, memoryMetricsFile, parseMemoryArgs, withDeadline } from './memory.mjs'

// What `app.getAppMetrics()` lists on a Mac a minute after boot, trimmed to the
// fields that the suite reads. Memory is in kilobytes.
const METRICS = [
  { pid: 100, type: 'Browser', memory: { workingSetSize: 204_800 } },
  { pid: 101, type: 'GPU', memory: { workingSetSize: 102_400 } },
  {
    pid: 102,
    type: 'Utility',
    name: 'Network Service',
    serviceName: 'network.mojom.NetworkService',
    memory: { workingSetSize: 30_720 },
  },
  {
    pid: 103,
    type: 'Utility',
    name: 'BuildDog Server',
    serviceName: 'node.mojom.NodeService',
    memory: { workingSetSize: 153_600 },
  },
  { pid: 104, type: 'Tab', memory: { workingSetSize: 256_000 } },
  { pid: 105, type: 'Tab', memory: { workingSetSize: 51_200 } },
]

test('each process kind is read in megabytes, and the renderers are added together', () => {
  assert.deepEqual(memoryFigures(METRICS), { main: 200, server: 150, renderer: 300, gpu: 100 })
})

test('the server is found by the name that it forks with, whatever the product is called', () => {
  const renamed = METRICS.map((entry) => (entry.pid === 103 ? { ...entry, name: 'Other Server' } : entry))
  assert.equal(memoryFigures(renamed).server, 150)
  const byServiceName = METRICS.map((entry) =>
    entry.pid === 103 ? { ...entry, name: undefined, serviceName: 'BuildDog Server' } : entry,
  )
  assert.equal(memoryFigures(byServiceName).server, 150)
})

test('a list without the server says so rather than reading as a saving', () => {
  const withoutServer = METRICS.filter((entry) => entry.pid !== 103)
  assert.throws(() => memoryFigures(withoutServer), /no server process/)
  assert.throws(() => memoryFigures([]), /no main, server, renderer process.*listed nothing/)
})

test('a missing GPU process leaves its figure out rather than failing', () => {
  const figures = memoryFigures(METRICS.filter((entry) => entry.type !== 'GPU'))
  assert.equal(figures.gpu, undefined)
  assert.equal(figures.main, 200)
})

test('the readings become a metrics file that the comparison reads', () => {
  const file = memoryMetricsFile(
    [
      { main: 200, server: 150, renderer: 300, gpu: 100 },
      { main: 210, server: 152, renderer: 296 },
    ],
    { commit: 'a'.repeat(40), idleSeconds: 90 },
  )
  validateMetricsFile(file)
  assert.deepEqual(file.metrics['memory.main_mb'], { value: 205, unit: 'mb' })
  assert.deepEqual(file.samples['memory.server_mb'], [150, 152])
  assert.deepEqual(file.samples['memory.gpu_mb'], [100])
  assert.deepEqual(file.memory, { idleSeconds: 90, runs: 2 })

  const grown = memoryMetricsFile(
    [
      { main: 260, server: 150, renderer: 300 },
      { main: 262, server: 151, renderer: 298 },
    ],
    { idleSeconds: 90 },
  )
  const results = Object.fromEntries(compareFiles(file, grown).map((result) => [result.name, result]))
  assert.equal(results['memory.main_mb'].unit, 'mb')
  assert.equal(results['memory.main_mb'].difference, 56)
  assert.equal(results['memory.server_mb'].verdict, 'same')
})

test('the options default to one launch and ninety idle seconds, and refuse nonsense', () => {
  assert.deepEqual(parseMemoryArgs([]), { runs: 1, idleSeconds: 90, json: null, root: null })
  assert.deepEqual(parseMemoryArgs(['--runs', '3', '--idle', '0.5', '--json', 'm.json', '--root', '../a']), {
    runs: 3,
    idleSeconds: 0.5,
    json: 'm.json',
    root: '../a',
  })
  assert.throws(() => parseMemoryArgs(['--runs', '0']), /--runs/)
  assert.throws(() => parseMemoryArgs(['--idle', 'soon']), /--idle/)
  assert.throws(() => parseMemoryArgs(['--wait']), /unknown argument: --wait/)
})

test('a mark that never arrives ends the wait with the message given', async () => {
  await assert.rejects(withDeadline(new Promise(() => {}), 10, 'no boot timeline'), /no boot timeline/)
  assert.equal(await withDeadline(Promise.resolve('report'), 1_000, 'unused'), 'report')
})

test('a measured launch inherits only the allowlisted environment', () => {
  const env = launchEnv('/tmp/profile', {
    PATH: '/bin',
    ELECTRON_RENDERER_URL: 'http://localhost:5173',
    NODE_ENV: 'development',
  })
  assert.equal(env.PATH, '/bin')
  assert.equal(env.ELECTRON_RENDERER_URL, undefined)
  assert.equal(env.NODE_ENV, undefined)
  assert.equal(env.SPRINTENGINE_STARTUP_TIMELINE, '1')
  assert.equal(env.SPRINTENGINE_USER_DATA_DIR, '/tmp/profile')
})
