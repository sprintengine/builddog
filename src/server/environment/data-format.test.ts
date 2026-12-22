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
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import {
  DATA_FORMAT_FILENAME,
  isDesktopStudioEntry,
  prepareDataFolder,
  serverKeeps,
  SET_ASIDE_NOTE_FILENAME,
  STUDIO_DATA_FORMAT,
  StudioDataFolderNotSetAsideError,
  StudioDataFolderUnreadableError,
  StudioDataTooNewError,
} from './data-format'

const parents: string[] = []
afterEach(() => {
  for (const dir of parents.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A data folder `data` in a parent of its own, so what is set aside beside it is cleaned up with it. */
function dataDir(files: Record<string, string> = {}): string {
  const parent = mkdtempSync(join(tmpdir(), 'se-format-'))
  parents.push(parent)
  const dir = join(parent, 'data')
  mkdirSync(dir)
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  return dir
}

const SERVER = { kind: 'server', keep: ['run', 'tmp', 'logs'] } as const
const DAY = () => new Date('2026-12-02T10:00:00Z')
const format = (dir: string) => JSON.parse(readFileSync(join(dir, DATA_FORMAT_FILENAME), 'utf8')) as unknown
const listed = (dir: string) => readdirSync(dir).sort()

test('a fresh folder is given this format; one in this format is left as it is', () => {
  const dir = dataDir()
  assert.deepEqual(prepareDataFolder(dir, { version: '2.0.0', layout: SERVER }), {
    format: STUDIO_DATA_FORMAT,
    setAsideTo: null,
  })
  assert.deepEqual(format(dir), { format: STUDIO_DATA_FORMAT, writtenBy: '2.0.0' })
  writeFileSync(join(dir, 'studio.sqlite'), 'rows')
  assert.equal(prepareDataFolder(dir, { version: '2.0.1', layout: SERVER }).setAsideTo, null)
  assert.deepEqual(listed(dir), [DATA_FORMAT_FILENAME, 'studio.sqlite'])
})

test('a format-5 folder and a format-10 folder are each set aside whole, beside it, and an empty one takes their place', () => {
  for (const old of [5, 10]) {
    const dir = dataDir({
      [DATA_FORMAT_FILENAME]: JSON.stringify({ format: old, writtenBy: '1.0.0' }),
      'studio.sqlite': 'old rows',
      'workspace-registry.json': '{}',
      'pull-requests/opened.json': '{}',
      'run/studio.lock': 'held',
      'tmp/upload': 'x',
      'logs/server.log': 'line',
    })
    const logged: string[] = []
    const prepared = prepareDataFolder(dir, { version: '2.0.0', layout: SERVER, now: DAY, log: (m) => logged.push(m) })
    assert.equal(prepared.setAsideTo, `${dir}-set-aside-2026-12-02`, `format ${old}`)
    assert.deepEqual(listed(dir), [DATA_FORMAT_FILENAME, 'logs', 'run', 'tmp'])
    assert.deepEqual(format(dir), { format: STUDIO_DATA_FORMAT, writtenBy: '2.0.0' })
    assert.equal(readFileSync(join(dir, 'run/studio.lock'), 'utf8'), 'held', 'the lock is not touched')
    assert.deepEqual(listed(prepared.setAsideTo!), [
      DATA_FORMAT_FILENAME,
      'pull-requests',
      'studio.sqlite',
      'workspace-registry.json',
    ])
    assert.equal(readFileSync(join(prepared.setAsideTo!, 'studio.sqlite'), 'utf8'), 'old rows', 'nothing is rewritten')
    assert.match(logged.join('\n'), /moved to .*-set-aside-2026-12-02.*Nothing was deleted/su)
    // Once is all: the next start finds this build's format.
    assert.equal(prepareDataFolder(dir, { version: '2.0.0', layout: SERVER, now: DAY }).setAsideTo, null)
  }
})

test('a folder with no format is taken as fresh, its files kept; one whose format does not read is set aside', () => {
  const seeded = dataDir({ 'tailnet-remote-settings.json': '{"enabled":true}' })
  assert.equal(prepareDataFolder(seeded, { version: '2.0.0', layout: SERVER, now: DAY }).setAsideTo, null)
  assert.deepEqual(listed(seeded), [DATA_FORMAT_FILENAME, 'tailnet-remote-settings.json'])

  const torn = dataDir({ [DATA_FORMAT_FILENAME]: '{"form' })
  assert.ok(prepareDataFolder(torn, { version: '2.0.0', layout: SERVER, now: DAY }).setAsideTo)
  assert.deepEqual(format(torn), { format: STUDIO_DATA_FORMAT, writtenBy: '2.0.0' })
})

test("a newer build's folder is refused, and nothing in it moves", () => {
  const dir = dataDir({
    [DATA_FORMAT_FILENAME]: JSON.stringify({ format: STUDIO_DATA_FORMAT + 1, writtenBy: '9.0.0' }),
    'studio.sqlite': 'newer rows',
  })
  assert.throws(
    () => prepareDataFolder(dir, { version: '2.0.0', layout: SERVER }),
    (error: unknown) =>
      error instanceof StudioDataTooNewError && /BuildDog 9\.0\.0.*Update this server/u.test(error.message),
  )
  assert.deepEqual(listed(dir), [DATA_FORMAT_FILENAME, 'studio.sqlite'])
  assert.equal(existsSync(`${dir}-set-aside-2026-12-02`), false)
})

test("on the desktop only BuildDog's own entries move; Chromium's profile stays where it is", () => {
  const chromium = [
    'Local State',
    'Preferences',
    'Cookies',
    'Local Storage/leveldb/000003.log',
    'IndexedDB/x',
    'GPUCache/data_0',
    'blob_storage/x',
    'databases/Databases.db',
    'DevToolsActivePort',
    'SingletonLock',
  ]
  const studio = [
    'studio.sqlite',
    'studio.sqlite-wal',
    'studio-environment.json',
    'github-token.bin',
    'automation.sock',
    'conversation-images/a.png',
    'worktree-pool/settings.json',
    'held-message-pictures/x.png',
  ]
  const kept = ['run/studio.lock', 'integration-ledger.json', 'tool-bin/studio', 'main-compile-cache/x']
  const dir = dataDir(Object.fromEntries([...chromium, ...studio, ...kept].map((name) => [name, 'x'])))
  writeFileSync(join(dir, DATA_FORMAT_FILENAME), JSON.stringify({ format: 10, writtenBy: '1.0.0' }))
  const prepared = prepareDataFolder(dir, { version: '2.0.0', layout: { kind: 'desktop' }, now: DAY })
  const top = (names: string[]) => [...new Set(names.map((name) => name.split('/')[0]!))].sort()
  assert.deepEqual(listed(dir), top([...chromium, ...kept, DATA_FORMAT_FILENAME]))
  assert.deepEqual(listed(prepared.setAsideTo!), top([...studio, DATA_FORMAT_FILENAME]))
  for (const name of top(chromium)) assert.equal(isDesktopStudioEntry(name), false, name)
})

test("the desktop's server does not move a folder its shell left: it refuses, in words", () => {
  const dir = dataDir({ [DATA_FORMAT_FILENAME]: JSON.stringify({ format: 9 }), 'studio.sqlite': 'rows' })
  assert.throws(
    () => prepareDataFolder(dir, { version: '2.0.0', layout: { kind: 'desktop' }, setAside: false }),
    (error: unknown) => error instanceof StudioDataFolderNotSetAsideError && /start it again/u.test(error.message),
  )
  assert.deepEqual(listed(dir), [DATA_FORMAT_FILENAME, 'studio.sqlite'])
  // A fresh folder it may still mark.
  const fresh = dataDir()
  assert.equal(
    prepareDataFolder(fresh, { version: '2.0.0', layout: { kind: 'desktop' }, setAside: false }).setAsideTo,
    null,
  )
  assert.deepEqual(format(fresh), { format: STUDIO_DATA_FORMAT, writtenBy: '2.0.0' })
})

test('a move a crash cut short is finished by the next start, into the same folder: never part old and part new', () => {
  const dir = dataDir({
    [DATA_FORMAT_FILENAME]: JSON.stringify({ format: 10 }),
    'studio.sqlite': 'rows',
    'run/studio.lock': 'held',
  })
  // The crash: the note was written and one entry had moved.
  const target = `${dir}-set-aside-2026-11-30`
  mkdirSync(target)
  writeFileSync(join(target, 'workspace-registry.json'), '{}')
  writeFileSync(join(dir, SET_ASIDE_NOTE_FILENAME), JSON.stringify({ to: target }))
  // A later day, and the old format still there: the note decides, not either of them.
  const prepared = prepareDataFolder(dir, { version: '2.0.0', layout: SERVER, now: DAY })
  assert.equal(prepared.setAsideTo, target)
  assert.deepEqual(listed(target), [DATA_FORMAT_FILENAME, 'studio.sqlite', 'workspace-registry.json'])
  assert.deepEqual(listed(dir), [DATA_FORMAT_FILENAME, 'run'])
  assert.deepEqual(format(dir), { format: STUDIO_DATA_FORMAT, writtenBy: '2.0.0' })
  assert.equal(existsSync(`${dir}-set-aside-2026-12-02`), false)

  // One cut short after the fresh format was written, before the note went:
  // finished again, and nothing of the old folder is left behind.
  writeFileSync(join(dir, SET_ASIDE_NOTE_FILENAME), JSON.stringify({ to: target }))
  prepareDataFolder(dir, { version: '2.0.0', layout: SERVER, now: DAY })
  assert.deepEqual(listed(dir), [DATA_FORMAT_FILENAME, 'run'])
})

test('a second folder set aside the same day gets a name of its own', () => {
  const dir = dataDir({ [DATA_FORMAT_FILENAME]: JSON.stringify({ format: 4 }), 'a.json': '1' })
  const first = prepareDataFolder(dir, { version: '2.0.0', layout: SERVER, now: DAY }).setAsideTo
  writeFileSync(join(dir, DATA_FORMAT_FILENAME), JSON.stringify({ format: 3 }))
  writeFileSync(join(dir, 'b.json'), '2')
  const second = prepareDataFolder(dir, { version: '2.0.0', layout: SERVER, now: DAY }).setAsideTo
  assert.equal(second, `${first}-2`)
  assert.deepEqual(listed(second!), ['b.json', DATA_FORMAT_FILENAME])
})

test('a server keeps run, tmp and a logs folder inside its data folder, and nothing outside it', () => {
  assert.deepEqual(serverKeeps('/srv/data', '/srv/data/logs'), ['run', 'tmp', 'logs'])
  assert.deepEqual(serverKeeps('/srv/data', '/srv/data/var/log'), ['run', 'tmp', 'var'])
  assert.deepEqual(serverKeeps('/srv/data', '/var/log/builddog'), ['run', 'tmp'])
})

test("a newer build's move a crash cut short is left to it: by its fresh format, or by its note", () => {
  // Its fresh format was written; its note was still there.
  const marked = dataDir({
    [DATA_FORMAT_FILENAME]: JSON.stringify({ format: STUDIO_DATA_FORMAT + 1, writtenBy: '9.0.0' }),
    'run/studio.lock': 'held',
  })
  const target = `${marked}-set-aside-2026-11-30`
  mkdirSync(target)
  writeFileSync(join(marked, SET_ASIDE_NOTE_FILENAME), JSON.stringify({ to: target }))
  assert.throws(() => prepareDataFolder(marked, { version: '2.0.0', layout: SERVER, now: DAY }), StudioDataTooNewError)
  assert.deepEqual(listed(marked), [DATA_FORMAT_FILENAME, 'run', SET_ASIDE_NOTE_FILENAME].sort())
  assert.deepEqual(format(marked), { format: STUDIO_DATA_FORMAT + 1, writtenBy: '9.0.0' })

  // Cut short before it: the old format had already moved, and only its note says whose move it is.
  const unmarked = dataDir({ 'studio.sqlite': 'rows' })
  const its = `${unmarked}-set-aside-2026-11-30`
  mkdirSync(its)
  writeFileSync(
    join(unmarked, SET_ASIDE_NOTE_FILENAME),
    JSON.stringify({ to: its, format: STUDIO_DATA_FORMAT + 1, writtenBy: '9.0.0' }),
  )
  assert.throws(
    () => prepareDataFolder(unmarked, { version: '2.0.0', layout: SERVER, now: DAY }),
    (error: unknown) => error instanceof StudioDataTooNewError && /BuildDog 9\.0\.0/u.test(error.message),
  )
  assert.deepEqual(listed(unmarked), [SET_ASIDE_NOTE_FILENAME, 'studio.sqlite'])
})

test('a format file that is there but cannot be read refuses the start, naming it, and nothing moves', () => {
  const dir = dataDir({ 'studio.sqlite': 'rows' })
  // A folder where the file should be: read as EISDIR, as a permission or disk error would be.
  mkdirSync(join(dir, DATA_FORMAT_FILENAME))
  assert.throws(
    () => prepareDataFolder(dir, { version: '2.0.0', layout: SERVER, now: DAY }),
    (error: unknown) =>
      error instanceof StudioDataFolderUnreadableError && error.message.includes(join(dir, DATA_FORMAT_FILENAME)),
  )
  assert.deepEqual(listed(dir), [DATA_FORMAT_FILENAME, 'studio.sqlite'])
  assert.equal(existsSync(`${dir}-set-aside-2026-12-02`), false)
})

test('a folder that cannot be set aside by renames refuses in words, naming it, before anything moves', () => {
  // A data folder that is a mount point: a rename cannot leave it.
  const mounted = dataDir({ [DATA_FORMAT_FILENAME]: JSON.stringify({ format: 9 }), 'studio.sqlite': 'rows' })
  assert.throws(
    () =>
      prepareDataFolder(mounted, {
        version: '2.0.0',
        layout: SERVER,
        now: DAY,
        deviceOf: (path) => (path === mounted ? 2 : 1),
      }),
    (error: unknown) =>
      error instanceof StudioDataFolderNotSetAsideError &&
      error.message.includes(mounted) &&
      /file system of its own.*to another folder yourself/su.test(error.message),
  )
  assert.deepEqual(listed(mounted), [DATA_FORMAT_FILENAME, 'studio.sqlite'])
  assert.equal(existsSync(join(mounted, SET_ASIDE_NOTE_FILENAME)), false, 'no move was begun')

  // A parent folder it may not write in.
  if (process.platform === 'win32' || process.getuid?.() === 0) return
  const locked = dataDir({ [DATA_FORMAT_FILENAME]: JSON.stringify({ format: 9 }), 'studio.sqlite': 'rows' })
  chmodSync(join(locked, '..'), 0o500)
  try {
    assert.throws(
      () => prepareDataFolder(locked, { version: '2.0.0', layout: SERVER, now: DAY }),
      (error: unknown) =>
        error instanceof StudioDataFolderNotSetAsideError &&
        /could not be made.*to another folder yourself/su.test(error.message),
    )
  } finally {
    chmodSync(join(locked, '..'), 0o700)
  }
  assert.deepEqual(listed(locked), [DATA_FORMAT_FILENAME, 'studio.sqlite'])
})

test('a set-aside note that cannot be read, or does not read, with no format beside it refuses: nothing is written over a half-moved folder', () => {
  // A note there that cannot be read (a folder in its place reads as EISDIR, as EIO or EACCES would fail).
  const unreadable = dataDir({ 'studio.sqlite': 'rows' })
  mkdirSync(join(unreadable, SET_ASIDE_NOTE_FILENAME))
  assert.throws(
    () => prepareDataFolder(unreadable, { version: '2.0.0', layout: SERVER, now: DAY }),
    (error: unknown) =>
      error instanceof StudioDataFolderUnreadableError && error.message.includes(SET_ASIDE_NOTE_FILENAME),
  )
  assert.equal(existsSync(join(unreadable, DATA_FORMAT_FILENAME)), false, 'no format was written')
  assert.deepEqual(listed(unreadable), [SET_ASIDE_NOTE_FILENAME, 'studio.sqlite'])

  // A note whose content does not say where its move was going, and the format already moved.
  const torn = dataDir({ [SET_ASIDE_NOTE_FILENAME]: '{"to":', 'studio.sqlite': 'rows' })
  assert.throws(
    () => prepareDataFolder(torn, { version: '2.0.0', layout: SERVER, now: DAY }),
    StudioDataFolderUnreadableError,
  )
  assert.equal(existsSync(join(torn, DATA_FORMAT_FILENAME)), false)

  // With the format still there, a torn note was written before anything moved: the move starts afresh.
  const early = dataDir({
    [DATA_FORMAT_FILENAME]: JSON.stringify({ format: 9 }),
    [SET_ASIDE_NOTE_FILENAME]: '{"to":',
    'studio.sqlite': 'rows',
  })
  assert.ok(prepareDataFolder(early, { version: '2.0.0', layout: SERVER, now: DAY }).setAsideTo)
})
