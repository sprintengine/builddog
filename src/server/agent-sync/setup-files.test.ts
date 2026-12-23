import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'

import { beforeEach, test, vi } from 'vitest'

import { MANAGED_SKILL_MANIFEST_FILE } from '../../main/builtin-skills'
import { writeFileAtomic } from '../platform/atomic-file'
import { SYNC_RUNTIMES } from './runtime-setups'
import { applySetupFiles, createSetupFileCache, readSetup, setupChecksum } from './setup-files'

// The files that a read of a setup reads in full, counted, and the files that were renamed.
const reads = vi.hoisted(() => ({ paths: [] as string[], renamed: [] as string[] }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const readFile = ((path: Parameters<typeof actual.readFile>[0], ...rest: unknown[]) => {
    reads.paths.push(String(path))
    return (actual.readFile as (...args: unknown[]) => unknown)(path, ...rest)
  }) as typeof actual.readFile
  const rename: typeof actual.rename = (from, to) => {
    reads.renamed.push(String(from))
    return actual.rename(from, to)
  }
  return { ...actual, readFile, rename, default: { ...actual, readFile, rename } }
})

const claude = SYNC_RUNTIMES.find((entry) => entry.runtime === 'claude-code')!

let root = ''

beforeEach(() => {
  root = join(mkdtempSync(join(tmpdir(), 'setup-files-')), 'claude')
  mkdirSync(join(root, 'skills', 'review'), { recursive: true })
  writeFileSync(join(root, 'CLAUDE.md'), '# Instructions\n')
  writeFileSync(join(root, 'skills', 'review', 'SKILL.md'), 'Review well.\n')
  reads.paths = []
})

/** The files of the setup that the read read in full, from its folder; not the marker of a skill that BuildDog copied in. */
const readNow = () =>
  reads.paths
    .filter((path) => path.startsWith(root) && !path.endsWith(MANAGED_SKILL_MANIFEST_FILE))
    .map((path) => relative(root, path))

/** A clock a minute ahead, so that the files just written count as still. */
const later = () => Date.now() + 60_000

test('a file that is the same as at the last read is not read again', async () => {
  const cache = createSetupFileCache(later)
  const first = await readSetup(claude, root, process.platform, { cache })
  assert.equal(first.ok, true)
  assert.deepEqual(readNow().sort(), ['CLAUDE.md', join('skills', 'review', 'SKILL.md')])

  reads.paths = []
  writeFileSync(join(root, 'CLAUDE.md'), '# Instructions, edited\n')
  const second = await readSetup(claude, root, process.platform, { cache })
  assert.deepEqual(readNow(), ['CLAUDE.md'])
  assert.ok(second.ok && first.ok)
  // The skill's bytes came from the cache, and are what is on disk.
  assert.deepEqual(
    second.files.map((file) => [file.path, file.bytes.toString('utf8')]),
    [
      ['CLAUDE.md', '# Instructions, edited\n'],
      ['skills/review/SKILL.md', 'Review well.\n'],
    ],
  )
})

test('an edit that keeps the size and the modification time is still noticed', async () => {
  const cache = createSetupFileCache(later)
  const path = join(root, 'CLAUDE.md')
  // A whole second, which every file system keeps exactly.
  const time = Math.floor(Date.now() / 1000) - 60
  utimesSync(path, time, time)
  const before = statSync(path)
  await readSetup(claude, root, process.platform, { cache })

  writeFileSync(path, '# Instruct1ons\n')
  utimesSync(path, time, time)
  assert.equal(statSync(path).size, before.size)
  assert.equal(statSync(path).mtimeMs, before.mtimeMs)
  const read = await readSetup(claude, root, process.platform, { cache })
  assert.ok(read.ok)
  assert.equal(read.files.find((file) => file.path === 'CLAUDE.md')?.bytes.toString('utf8'), '# Instruct1ons\n')
})

test('a file changed a moment ago is read again until it has been still for a while', async () => {
  // The real clock: the files were written just now.
  const cache = createSetupFileCache()
  await readSetup(claude, root, process.platform, { cache })
  reads.paths = []
  await readSetup(claude, root, process.platform, { cache })
  assert.equal(readNow().length, 2)
})

test('what a server that was killed during a write left behind is no part of the setup, and any other .tmp file is', async () => {
  const skill = join(root, 'skills', 'review')
  reads.renamed = []
  await writeFileAtomic(join(skill, 'SKILL.md'), 'Review well.\n')
  // The name that the write really used, put back as if it had never been renamed.
  const leftover = basename(reads.renamed[0]!)
  assert.match(leftover, /^\.SKILL\.md\..+\.tmp$/u)
  for (const name of [leftover, 'notes.tmp', '.SKILL.md.tmp', '.SKILL.md.12.old.tmp'])
    writeFileSync(join(skill, name), 'x')

  const read = await readSetup(claude, root, process.platform)
  assert.ok(read.ok)
  assert.deepEqual(
    read.files.map((file) => file.path),
    [
      'CLAUDE.md',
      'skills/review/.SKILL.md.12.old.tmp',
      'skills/review/.SKILL.md.tmp',
      'skills/review/SKILL.md',
      'skills/review/notes.tmp',
    ],
  )
})

test.skipIf(process.platform === 'win32')(
  'a script that goes through Windows can be run where it arrives, and one edited there stays so',
  async () => {
    const context = { platform: process.platform, env: {}, home: root }
    const read = async (from: string) => {
      const setup = await readSetup(claude, from, process.platform)
      assert.ok(setup.ok)
      return setup.files
    }
    /** Read as Windows reads: with no executable bit. */
    const readOnWindows = async (from: string) => {
      const real = process.platform
      Object.defineProperty(process, 'platform', { value: 'win32' })
      try {
        const setup = await readSetup(claude, from, real)
        assert.ok(setup.ok)
        return setup.files
      } finally {
        Object.defineProperty(process, 'platform', { value: real })
      }
    }
    mkdirSync(join(root, 'hooks'))
    writeFileSync(join(root, 'hooks', 'check.sh'), '#!/bin/sh\necho one\n')
    writeFileSync(join(root, 'hooks', 'plain.js'), 'edited on Windows\n')
    const offered = await readOnWindows(root)
    assert.deepEqual(
      offered.filter((file) => file.executable).map((file) => file.path),
      ['hooks/check.sh'],
    )

    const mac = join(mkdtempSync(join(tmpdir(), 'setup-files-mac-')), 'claude')
    mkdirSync(join(mac, 'hooks'), { recursive: true })
    // This one can be run on the Mac already, and Windows cannot tell.
    writeFileSync(join(mac, 'hooks', 'plain.js'), 'before\n')
    chmodSync(join(mac, 'hooks', 'plain.js'), 0o755)
    const files = new Map(
      offered.map((file) => [file.path, { data: file.bytes.toString('base64'), executable: file.executable }]),
    )
    const failed = await applySetupFiles({ entry: claude, root: mac, context, from: root, files })
    assert.equal(failed.size, 0)
    const mode = (path: string) => statSync(join(mac, path)).mode & 0o111
    assert.equal(mode('hooks/check.sh'), 0o111)
    assert.equal(mode('hooks/plain.js'), 0o111)
    assert.equal(mode('CLAUDE.md'), 0)
    // Neither machine sees a change in what the other one has, so nothing goes back and forth.
    assert.equal(setupChecksum(await read(mac), root), setupChecksum(offered, root))
  },
)
