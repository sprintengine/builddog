import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { beforeEach, test, vi } from 'vitest'

import { MANAGED_SKILL_MANIFEST_FILE } from '../../main/builtin-skills'
import { SYNC_RUNTIMES } from './runtime-setups'
import { createSetupFileCache, readSetup } from './setup-files'

// The files that a read of a setup reads in full, counted.
const reads = vi.hoisted(() => ({ paths: [] as string[] }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const readFile = ((path: Parameters<typeof actual.readFile>[0], ...rest: unknown[]) => {
    reads.paths.push(String(path))
    return (actual.readFile as (...args: unknown[]) => unknown)(path, ...rest)
  }) as typeof actual.readFile
  return { ...actual, readFile, default: { ...actual, readFile } }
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

test("a setup was written when its newest whole file was, and a shaped file's time does not count", async () => {
  utimesSync(join(root, 'CLAUDE.md'), 100, 100)
  utimesSync(join(root, 'skills', 'review', 'SKILL.md'), 300, 300)
  // BuildDog and Claude rewrite these for reasons of their own, so they say nothing of when the setup was written.
  writeFileSync(join(root, 'settings.json'), '{"model":"opus"}\n')
  writeFileSync(join(root, '.claude.json'), '{"mcpServers":{"docs":{"command":"docs"}}}\n')
  const read = await readSetup(claude, root, process.platform)
  assert.ok(read.ok)
  assert.deepEqual(read.files.map((file) => file.path).sort(), [
    '.claude.json',
    'CLAUDE.md',
    'settings.json',
    'skills/review/SKILL.md',
  ])
  assert.equal(read.writtenAt, 300_000)
})
