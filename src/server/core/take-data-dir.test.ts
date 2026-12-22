import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, test } from 'vitest'

import type { DiagnosticLogInput } from '../../shared/ipc/diagnostics'
import { createNodeStudioPlatform } from '../platform/platform'
import { createUnavailableSecretCipher } from '../platform/secret-cipher'
import { acquireDataDirLock, DATA_DIR_RECORD_FILE, DISPLACED_SERVER_FILE } from './data-dir'
import { STUDIO_DATABASE_FILENAME } from '../db/database'
import { STUDIO_DATA_FORMAT } from '../environment/data-format'
import { STUDIO_ENVIRONMENT_FILENAME } from '../environment/environment-id'
import { openDataDirDatabase, StudioDataDirBusyError, StudioDataDirUnusableError, takeDataDir } from './take-data-dir'

const directories: string[] = []
function dataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), 'studio-take-data-dir-'))
  directories.push(directory)
  return directory
}
afterEach(() => {
  for (const directory of directories.splice(0)) {
    chmodSync(directory, 0o700)
    rmSync(directory, { recursive: true, force: true })
  }
})

function platformAt(dir: string, secrets = true) {
  return createNodeStudioPlatform({
    dataDir: dir,
    packaged: false,
    version: '1.0.0',
    ...(secrets ? {} : { secrets: createUnavailableSecretCipher('off') }),
  })
}

function fsError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: simulated`), { code })
}

test('the desktop starts whatever the lock or the record throws: no permission, a full disk, a busy file', () => {
  for (const code of ['EACCES', 'ENOSPC', 'EBUSY', 'EPERM']) {
    const dir = dataDir()
    const logged: DiagnosticLogInput[] = []
    const taken = takeDataDir(platformAt(dir), 'desktop', {
      acquire: () => {
        throw fsError(code)
      },
      record: () => {
        throw fsError(code)
      },
      log: (diagnostic) => logged.push(diagnostic),
    })
    assert.equal(taken.lock, null, code)
    assert.deepEqual(
      logged.map((entry) => entry.title),
      ['Data directory lock not taken', 'Data directory record not written'],
      code,
    )
    assert.match(logged[0]!.details ?? '', new RegExp(code))
  }
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a data directory nothing can write is refused to the desktop and to a server: its records cannot be kept there',
  () => {
    const dir = dataDir()
    chmodSync(dir, 0o500)
    const logged: DiagnosticLogInput[] = []
    assert.throws(
      () => takeDataDir(platformAt(dir), 'desktop', { log: (diagnostic) => logged.push(diagnostic) }),
      StudioDataDirUnusableError,
    )
    assert.ok(
      logged.some((entry) => /EACCES/.test(entry.details ?? '')),
      'the lock it could not take is said too',
    )
    assert.throws(() => takeDataDir(platformAt(dir), 'server'), StudioDataDirUnusableError)
  },
)

test('the desktop takes over a lock a previous desktop run left, whatever its host or process says', () => {
  const dir = dataDir()
  // A Mac's host name changes with the network; the old run's process id may be anyone's now.
  assert.ok(acquireDataDirLock(dir, 'desktop', { pid: 1, hostname: 'dev-macbook-air.local', isRunning: () => true }).ok)
  const logged: DiagnosticLogInput[] = []
  const taken = takeDataDir(platformAt(dir), 'desktop', { log: (diagnostic) => logged.push(diagnostic) })
  assert.ok(taken.lock?.isHeld())
  assert.deepEqual(logged, [])
})

test('the desktop displaces a running server and waits for it to exit before it reads the data', () => {
  const dir = dataDir()
  assert.ok(acquireDataDirLock(dir, 'server', { pid: 4242 }).ok)
  let looks = 0
  let formatAt = -1
  const logged: DiagnosticLogInput[] = []
  const taken = takeDataDir(platformAt(dir), 'desktop', {
    acquire: (directory, role, deps) => acquireDataDirLock(directory, role, { ...deps, isRunning: () => true }),
    // The server is still writing for its first few looks.
    isRunning: (pid) => pid === 4242 && ++looks < 4,
    pollMs: 5,
    prepareFormat: () => {
      formatAt = looks
    },
    log: (diagnostic) => logged.push(diagnostic),
  })
  assert.ok(taken.lock?.isHeld())
  assert.match(logged[0]!.message, /pid 4242/)
  assert.equal(formatAt, 4, 'the data is read only once the server has gone')
  taken.lock?.release()
})

test('a displaced server that does not exit is waited for, then refused, the lock let go', () => {
  const dir = dataDir()
  assert.ok(acquireDataDirLock(dir, 'server', { pid: 4242 }).ok)
  let migrated = false
  assert.throws(
    () =>
      takeDataDir(platformAt(dir), 'desktop', {
        acquire: (directory, role, deps) => acquireDataDirLock(directory, role, { ...deps, isRunning: () => true }),
        isRunning: () => true,
        waitForServerMs: 30,
        pollMs: 5,
        prepareFormat: () => {
          migrated = true
        },
        log: () => undefined,
      }),
    (error: unknown) =>
      error instanceof StudioDataDirUnusableError &&
      /pid 4242\) was asked to stop but is still using/u.test(error.message),
  )
  assert.equal(migrated, false)
  assert.equal(existsSync(join(dir, 'run', 'studio.lock')), false)
})

test('a displaced server outlasting the wait is remembered: every later start waits for it, and a server is refused, until it exits', () => {
  const dir = dataDir()
  assert.ok(acquireDataDirLock(dir, 'server', { pid: 4242 }).ok)
  let running = true
  let migrated = 0
  const desktop = () =>
    takeDataDir(platformAt(dir), 'desktop', {
      acquire: (directory, role, deps) => acquireDataDirLock(directory, role, { ...deps, isRunning: () => running }),
      isRunning: (pid) => pid === 4242 && running,
      waitForServerMs: 20,
      pollMs: 5,
      prepareFormat: () => {
        migrated += 1
      },
      log: () => undefined,
    })
  const refusal = (error: unknown) =>
    error instanceof StudioDataDirUnusableError &&
    /pid 4242\) was asked to stop but is still using/u.test(error.message)
  assert.throws(desktop, refusal)
  assert.ok(existsSync(join(dir, DISPLACED_SERVER_FILE)), 'its record outlives the refusal')
  // The lock this start took is gone with it: the next start finds no holder, and waits for the record all the same.
  assert.throws(desktop, refusal)
  assert.throws(
    () => takeDataDir(platformAt(dir), 'server', { isRunning: (pid) => pid === 4242 && running }),
    (error: unknown) => error instanceof StudioDataDirBusyError && error.holder.pid === 4242,
  )
  assert.equal(migrated, 0, 'nothing was read while it ran')

  running = false
  const taken = desktop()
  assert.ok(taken.lock?.isHeld())
  assert.equal(migrated, 1)
  assert.equal(existsSync(join(dir, DISPLACED_SERVER_FILE)), false, 'forgotten once its exit was seen')
  taken.lock?.release()
})

test('a displaced server record that does not read holds every start until it is removed by hand', () => {
  const dir = dataDir()
  mkdirSync(join(dir, 'run'), { recursive: true })
  writeFileSync(join(dir, DISPLACED_SERVER_FILE), 'not json')
  assert.throws(
    () => takeDataDir(platformAt(dir), 'desktop', { waitForServerMs: 10, pollMs: 5, log: () => undefined }),
    (error: unknown) => error instanceof StudioDataDirUnusableError && /delete that file/u.test(error.message),
  )
})

test('a server refuses a held directory, an unusable one, and sealing into a desktop one', () => {
  const held = dataDir()
  assert.ok(acquireDataDirLock(held, 'server', { pid: 4242, isRunning: () => true }).ok)
  assert.throws(
    () =>
      takeDataDir(platformAt(held), 'server', {
        acquire: (directory, role) => acquireDataDirLock(directory, role, { isRunning: () => true }),
      }),
    StudioDataDirBusyError,
  )

  const full = dataDir()
  assert.throws(
    () =>
      takeDataDir(platformAt(full), 'server', {
        acquire: () => {
          throw fsError('ENOSPC')
        },
      }),
    (error: unknown) => error instanceof StudioDataDirUnusableError && /ENOSPC/.test(error.message),
  )

  const desktop = dataDir()
  writeFileSync(join(desktop, 'Local State'), '{}')
  writeFileSync(join(desktop, 'format.json'), JSON.stringify({ format: 4 }))
  writeFileSync(join(desktop, STUDIO_DATABASE_FILENAME), 'rows')
  assert.throws(() => takeDataDir(platformAt(desktop), 'server', { log: () => undefined }), /keychain sealed/)
  // A desktop's folder an older build wrote is set aside as the desktop would: Chromium's profile stays.
  assert.ok(existsSync(join(desktop, 'Local State')))
  assert.equal(existsSync(join(desktop, STUDIO_DATABASE_FILENAME)), false)
  assert.equal(existsSync(join(desktop, 'run', 'studio.lock')), false, 'the lock is let go on refusal')
  // With its secrets off, it may share the directory, and records nothing.
  const shared = takeDataDir(platformAt(desktop, false), 'server')
  assert.ok(shared.lock?.isHeld())
  assert.equal(existsSync(join(desktop, DATA_DIR_RECORD_FILE)), false)
})

test('data newer than this build reads is refused to a server and to the desktop, and the lock let go', () => {
  const newer = dataDir()
  writeFileSync(join(newer, 'format.json'), JSON.stringify({ format: 99, writtenBy: '9.0.0' }))
  assert.throws(
    () => takeDataDir(platformAt(newer), 'server'),
    (error: unknown) =>
      error instanceof StudioDataDirUnusableError &&
      /written by BuildDog 9\.0\.0.*Update this server/u.test(error.message),
  )
  assert.equal(existsSync(join(newer, 'run', 'studio.lock')), false, 'the lock is let go on refusal')
  assert.throws(
    () => takeDataDir(platformAt(newer), 'desktop', { log: () => undefined }),
    (error: unknown) =>
      error instanceof StudioDataDirUnusableError && /written by BuildDog 9\.0\.0/u.test(error.message),
  )
  assert.equal(existsSync(join(newer, 'run', 'studio.lock')), false, 'the desktop lets it go too')

  // A directory with no marker is brought to this build's format as it is taken.
  const fresh = dataDir()
  takeDataDir(platformAt(fresh), 'server').lock?.release()
  assert.deepEqual(JSON.parse(readFileSync(join(fresh, 'format.json'), 'utf8')), {
    format: STUDIO_DATA_FORMAT,
    writtenBy: '1.0.0',
  })
})

test("a server sets an older folder aside before it writes its cipher's record, keeping its lock, and builds a fresh database", async () => {
  const dir = dataDir()
  writeFileSync(join(dir, 'format.json'), JSON.stringify({ format: 5, writtenBy: '1.0.0' }))
  writeFileSync(join(dir, DATA_DIR_RECORD_FILE), JSON.stringify({ secrets: 'desktop-keychain' }))
  writeFileSync(join(dir, STUDIO_DATABASE_FILENAME), 'an older database')
  const logged: DiagnosticLogInput[] = []
  const taken = takeDataDir(platformAt(dir), 'server', { log: (entry) => logged.push(entry) })
  assert.ok(taken.lock?.isHeld(), 'the lock in run/ stays where it is, held')
  assert.deepEqual(
    logged.map((entry) => entry.title),
    ['Data folder set aside'],
  )
  assert.ok(existsSync(join(`${dir}-set-aside-${new Date().toISOString().slice(0, 10)}`, STUDIO_DATABASE_FILENAME)))
  // The record that said the desktop sealed it went with the rest: this server seals the fresh one.
  assert.deepEqual(JSON.parse(readFileSync(join(dir, DATA_DIR_RECORD_FILE), 'utf8')).secrets, 'server-key')
  const database = openDataDirDatabase(dir, taken.lock)
  assert.deepEqual(await database.all('SELECT id FROM chats'), [])
  await database.close()
  taken.lock?.release()
  for (const name of readdirSync(join(dir, '..')))
    if (name.startsWith(`${basename(dir)}-set-aside-`)) directories.push(join(dir, '..', name))
})

test("a database that cannot be opened stops a server's start in its own words and lets the lock go", () => {
  const dir = dataDir()
  const taken = takeDataDir(platformAt(dir), 'server')
  writeFileSync(join(dir, STUDIO_DATABASE_FILENAME), 'not a database\n'.repeat(300))
  assert.throws(
    () => openDataDirDatabase(dir, taken.lock),
    (error: unknown) =>
      error instanceof StudioDataDirUnusableError &&
      /is damaged or isn't a SQLite database, so BuildDog can't start\. To/u.test(error.message),
  )
  assert.equal(taken.lock?.isHeld(), false, 'the lock is let go on refusal')
})

test('a fresh data folder is taken and its id made; one whose id file does not read is refused, naming the file, on either side', () => {
  // Fresh: the id is created, and kept for the next start.
  const fresh = dataDir()
  for (const role of ['desktop', 'server'] as const) {
    const taken = takeDataDir(platformAt(fresh, role === 'desktop'), role, { log: () => undefined })
    taken.lock?.release()
  }
  const kept = JSON.parse(readFileSync(join(fresh, STUDIO_ENVIRONMENT_FILENAME), 'utf8')) as { id: string }
  assert.match(kept.id, /^[0-9a-f-]{36}$/u)

  // There, but not readable (a directory stands in for a file a scanner holds):
  // never a run under an id the next run would not have.
  for (const role of ['desktop', 'server'] as const) {
    const dir = dataDir()
    writeFileSync(join(dir, 'format.json'), JSON.stringify({ format: STUDIO_DATA_FORMAT }))
    mkdirSync(join(dir, STUDIO_ENVIRONMENT_FILENAME))
    assert.throws(
      () => takeDataDir(platformAt(dir, role === 'desktop'), role, { log: () => undefined }),
      (error: unknown) =>
        error instanceof StudioDataDirUnusableError &&
        error.message.includes(join(dir, STUDIO_ENVIRONMENT_FILENAME)) &&
        /, so BuildDog can't be sure of its own id\. Nothing was changed\. Make/u.test(error.message),
      role,
    )
    assert.equal(existsSync(join(dir, 'run', 'studio.lock')), false, `${role}: the lock is let go`)
  }
})
