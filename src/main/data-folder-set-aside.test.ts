import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import type { DiagnosticLogInput } from '../shared/ipc/diagnostics'
import { createNodeStudioPlatform } from '../server/platform/platform'
import { acquireDataDirLock } from '../server/core/data-dir'
import { prepareDataFolderAtStart, refuseStartOverDataFolder, takeDataFolderSetAside } from './data-folder-set-aside'

const parents: string[] = []
afterEach(() => {
  for (const dir of parents.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function userData(files: Record<string, string>): string {
  const parent = mkdtempSync(join(tmpdir(), 'se-user-data-'))
  parents.push(parent)
  const dir = join(parent, 'BuildDog')
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  return dir
}

const platformAt = (dir: string) => createNodeStudioPlatform({ dataDir: dir, packaged: false, version: '2.0.0' })

test('an older folder is set aside at start, said in the log, and told to the first window once', () => {
  const dir = userData({
    'format.json': JSON.stringify({ format: 10, writtenBy: '1.0.0' }),
    'studio.sqlite': 'rows',
    'Local State': '{}',
  })
  const logged: DiagnosticLogInput[] = []
  prepareDataFolderAtStart(platformAt(dir), {
    log: (entry) => logged.push(entry),
    now: () => new Date('2026-12-02T09:00:00Z'),
  })
  const setAside = takeDataFolderSetAside()
  assert.equal(setAside, `${dir}-set-aside-2026-12-02`)
  assert.equal(takeDataFolderSetAside(), null, 'once')
  assert.ok(existsSync(join(setAside!, 'studio.sqlite')))
  assert.ok(existsSync(join(dir, 'Local State')), "Electron's entries stay")
  assert.equal(existsSync(join(dir, 'run', 'studio.lock')), false, 'the lock is given back for the server')
  assert.deepEqual(
    logged.map((entry) => [entry.level, entry.title]),
    [['warning', 'Data folder set aside']],
  )

  // The next start finds this format: nothing to tell.
  prepareDataFolderAtStart(platformAt(dir), { log: (entry) => logged.push(entry) })
  assert.equal(takeDataFolderSetAside(), null)
  assert.deepEqual(readdirSync(dir).sort(), ['Local State', 'format.json', 'run'])
})

test('a BuildDog server still on the folder is waited for, and the folder left as it is when it does not stop', () => {
  const dir = userData({ 'format.json': JSON.stringify({ format: 10 }), 'studio.sqlite': 'rows' })
  assert.ok(acquireDataDirLock(dir, 'server', { pid: 4242 }).ok)
  const logged: DiagnosticLogInput[] = []
  prepareDataFolderAtStart(platformAt(dir), {
    acquire: (directory, role, deps) => acquireDataDirLock(directory, role, { ...deps, isRunning: () => true }),
    isRunning: () => true,
    waitForServerMs: 20,
    pollMs: 5,
    log: (entry) => logged.push(entry),
  })
  assert.equal(takeDataFolderSetAside(), null)
  assert.ok(existsSync(join(dir, 'studio.sqlite')), 'nothing moved under a running server')
})

test('a folder whose run lock cannot be taken is never moved: a start that needs a move refuses in words', () => {
  const dir = userData({ 'format.json': JSON.stringify({ format: 10 }), 'studio.sqlite': 'live rows' })
  const logged: DiagnosticLogInput[] = []
  prepareDataFolderAtStart(platformAt(dir), {
    acquire: () => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    },
    log: (entry) => logged.push(entry),
  })
  assert.equal(takeDataFolderSetAside(), null)
  assert.ok(existsSync(join(dir, 'studio.sqlite')), 'the database stays where it is')
  assert.equal(
    readdirSync(join(dir, '..')).some((name) => name.includes('set-aside')),
    false,
  )
  assert.match(logged.at(-1)?.message ?? '', /older BuildDog.*run lock could not be taken: EACCES/su)
})

test('a folder that cannot be started on refuses the start: the person is told why, may open the log, and the app quits', async () => {
  const dir = userData({ 'format.json': JSON.stringify({ format: 99, writtenBy: '9.0.0' }), 'studio.sqlite': 'rows' })
  const refusal = prepareDataFolderAtStart(platformAt(dir), { log: () => undefined })
  assert.match(refusal ?? '', /BuildDog 9\.0\.0/u)
  assert.ok(existsSync(join(dir, 'studio.sqlite')), 'nothing moved')

  const said: string[] = []
  const events: string[] = []
  await refuseStartOverDataFolder(refusal!, {
    whenReady: async () => void events.push('ready'),
    ask: async (box) => {
      said.push(box.detail)
      return 0
    },
    openLogs: async () => void events.push('logs'),
    exit: (code) => void events.push(`exit ${code}`),
  })
  assert.deepEqual(said, [refusal])
  assert.deepEqual(events, ['ready', 'logs', 'exit 1'])

  // A folder this build reads starts as it should: no refusal.
  const fresh = userData({})
  assert.equal(prepareDataFolderAtStart(platformAt(fresh), { log: () => undefined }), null)
})

test('a displaced server that cannot be recorded is not waited for, so nothing moves under it', () => {
  const dir = userData({ 'format.json': JSON.stringify({ format: 10 }), 'studio.sqlite': 'rows a server writes' })
  assert.ok(acquireDataDirLock(dir, 'server', { pid: 4242 }).ok)
  const logged: DiagnosticLogInput[] = []
  const refusal = prepareDataFolderAtStart(platformAt(dir), {
    acquire: (directory, role, deps) => acquireDataDirLock(directory, role, { ...deps, isRunning: () => true }),
    isRunning: () => true,
    recordDisplaced: () => {
      throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
    },
    log: (entry) => logged.push(entry),
  })
  assert.match(refusal ?? '', /could not be recorded.*EIO/su)
  assert.ok(existsSync(join(dir, 'studio.sqlite')), 'the database stays where it is')
  assert.equal(
    readdirSync(join(dir, '..')).some((name) => name.includes('set-aside')),
    false,
  )
})
