import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test, vi } from 'vitest'

import type { RipgrepBinary } from './ripgrep-binary'

const binary = vi.hoisted(() => ({ current: null as RipgrepBinary | null, git: true }))

vi.mock('./ripgrep-binary', async (importActual) => {
  const actual = await importActual<typeof import('./ripgrep-binary')>()
  return {
    ...actual,
    ripgrepBinary: async () => binary.current ?? actual.ripgrepBinary(),
    programOnPath: async (name: string) => (binary.git ? actual.programOnPath(name) : null),
    markRipgrepUnusable: (message: string) => {
      binary.current = { ok: false, message }
    },
  }
})

const disk = vi.hoisted(() => ({ foldersRead: [] as string[] }))

vi.mock('fs/promises', async (importActual) => {
  const actual = await importActual<typeof import('fs/promises')>()
  return {
    ...actual,
    opendir: (path: string) => {
      disk.foldersRead.push(path)
      return actual.opendir(path)
    },
  }
})

const { searchContent, searchFiles, cancelActiveFileSearch, cancelAllFileSearches } =
  await import('./filesystem-search')

let scratch = ''
let sender = 1000

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'builddog-search-'))
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

/** A fresh root per case: the quick-open list is held per root, and each case wants its own engine's. */
async function project(name: string): Promise<string> {
  const root = join(scratch, name)
  await mkdir(join(root, 'src', 'deep'), { recursive: true })
  await mkdir(join(root, 'node_modules', 'dep'), { recursive: true })
  await mkdir(join(root, '.cache'), { recursive: true })
  await writeFile(join(root, 'src', 'app.ts'), 'export const needle = 1\n')
  await writeFile(join(root, 'src', 'deep', 'app.test.ts'), 'needle\n')
  await writeFile(join(root, 'README.md'), 'no match here\n')
  await writeFile(join(root, 'node_modules', 'dep', 'app.js'), 'needle\n')
  await writeFile(join(root, '.cache', 'app.json'), 'needle\n')
  // Excluded as a directory, listed as a file.
  await mkdir(join(root, 'build'), { recursive: true })
  await writeFile(join(root, 'build', 'app.o'), '')
  await writeFile(join(root, 'src', 'build'), '#!/bin/sh\n')
  return root
}

function relativeNames(root: string, paths: string[]): string[] {
  return paths.map((path) => path.slice(root.length + 1).replace(/\\/g, '/')).sort()
}

test('explicit cancellation fences a file search even while its root is being checked', async () => {
  binary.current = null
  const root = await project('cancelled')
  const owner = ++sender
  const pending = searchFiles(owner, { rootPath: root, query: 'app' })
  cancelActiveFileSearch(owner)
  const result = await pending
  assert.equal(result.ok, true)
  assert.deepEqual(result.ok ? result.results : null, [])
  const fresh = await searchFiles(owner, { rootPath: root, query: 'app' })
  assert.ok(fresh.ok && fresh.results.length === 2)
})

test('mention channels neither supersede default file search nor cancel another panel', async () => {
  binary.current = null
  const root = await project('isolated-channels')
  const owner = ++sender
  const regular = searchFiles(owner, { rootPath: root, query: 'app' })
  const mentionA = searchFiles(owner, { rootPath: root, query: 'app', purpose: 'mention', channel: 'panel-a' })
  const mentionB = searchFiles(owner, { rootPath: root, query: 'app', purpose: 'mention', channel: 'panel-b' })
  cancelActiveFileSearch(owner, 'panel-a')
  const [normal, cancelled, surviving] = await Promise.all([regular, mentionA, mentionB])
  assert.ok(normal.ok && normal.results.length === 2)
  assert.ok(cancelled.ok && cancelled.results.length === 0)
  assert.ok(surviving.ok && surviving.results.length === 2)
  const all = [undefined, 'panel-a', 'panel-b'].map((channel) =>
    searchFiles(owner, { rootPath: root, query: 'app', channel }),
  )
  const otherWindow = searchFiles(++sender, { rootPath: root, query: 'app', channel: 'panel-b' })
  cancelAllFileSearches(owner)
  for (const result of await Promise.all(all)) assert.ok(result.ok && result.results.length === 0)
  const unaffected = await otherWindow
  assert.ok(unaffected.ok && unaffected.results.length === 2)
})

test('mention search ranks past the first fifty matches, supports subsequences and empty folders', async () => {
  const root = await project('mentions-ranked')
  for (let index = 0; index < 70; index++) await writeFile(join(root, `app-${index}.ts`), '')
  await mkdir(join(root, 'zz-empty'), { recursive: true })
  await writeFile(join(root, 'src', 'deep', 'app'), '')
  await writeFile(join(root, 'src', 'UserProfile.ts'), '')
  const search = (query: string) => searchFiles(++sender, { rootPath: root, query, limit: 50, purpose: 'mention' })
  const ranked = await search('app')
  assert.ok(ranked.ok)
  assert.equal(ranked.results[0].path, join(root, 'src', 'deep', 'app'))
  assert.equal(ranked.results.length, 50)
  assert.equal(ranked.truncated, true)
  const subsequence = await search('usrprf')
  assert.ok(subsequence.ok)
  assert.equal(subsequence.results[0].name, 'UserProfile.ts')
  const folder = await search('zz-empty')
  assert.ok(folder.ok)
  assert.deepEqual(
    folder.results.map(({ name, isDir }) => ({ name, isDir })),
    [{ name: 'zz-empty', isDir: true }],
  )
  const owner = ++sender
  const cancelled = searchFiles(owner, { rootPath: root, query: 'app', purpose: 'mention' })
  cancelActiveFileSearch(owner)
  const result = await cancelled
  assert.ok(result.ok && result.results.length === 0)
})

test('mention walks honor nested ignore precedence, exceptions and excluded parent directories', async () => {
  const root = await project('mentions-ignored')
  await writeFile(join(root, '.gitignore'), '*.log\nblocked/\n')
  await writeFile(join(root, '.ignore'), 'ignored/\n')
  await writeFile(join(root, '.rgignore'), 'rg-hidden/\n!src/keep.log\n')
  await mkdir(join(root, 'blocked'), { recursive: true })
  await mkdir(join(root, 'ignored'), { recursive: true })
  await mkdir(join(root, 'rg-hidden'), { recursive: true })
  await writeFile(join(root, 'src', '.gitignore'), '!nested.log\nkeep.log\n')
  await writeFile(join(root, 'src', 'nested.log'), '')
  await writeFile(join(root, 'src', 'keep.log'), '')
  await writeFile(join(root, 'src', 'hidden.log'), '')
  await writeFile(join(root, 'blocked', '.gitignore'), '!rescued.log\n')
  await writeFile(join(root, 'blocked', 'rescued.log'), '')
  await symlink(join(root, 'src'), join(root, 'linked-src'))
  const search = (query: string) => searchFiles(++sender, { rootPath: root, query, purpose: 'mention' })
  const logs = await search('log')
  assert.ok(logs.ok)
  assert.deepEqual(logs.results.map((entry) => entry.name).sort(), ['keep.log', 'nested.log'])
  for (const query of ['blocked', 'ignored', 'rg-hidden', 'linked-src']) {
    const result = await search(query)
    assert.ok(result.ok && result.results.length === 0, query)
  }
})

test('a mention reads again only the folders that changed, and always finds what was just made', async () => {
  const real = await project('mentions-held')
  await writeFile(join(real, 'src', '.gitignore'), '*.log\n')
  // Reached through a link, whose own times say nothing about the folder.
  const root = join(scratch, 'mentions-held-link')
  await symlink(real, root, 'dir')
  const found = async (query: string) => {
    disk.foldersRead = []
    const result = await searchFiles(++sender, { rootPath: root, query, purpose: 'mention' })
    assert.ok(result.ok)
    return {
      paths: relativeNames(
        root,
        result.results.map((entry) => entry.path),
      ),
      read: disk.foldersRead.map((path) => path.slice(root.length + 1).replace(/\\/g, '/')).sort(),
    }
  }
  // As if everything on disk had been written a while ago: what changed only just now is not kept.
  const clock = vi.spyOn(Date, 'now')
  const later = (ms: number) => clock.mockImplementation(() => performance.timeOrigin + performance.now() + ms)
  try {
    later(0)
    await found('fresh')
    assert.deepEqual((await found('fresh')).read, ['', 'src', 'src/deep'], 'too recent to be trusted')
    later(60_000)
    await found('fresh')
    assert.deepEqual(await found('fresh'), { paths: [], read: [] }, 'nothing changed, so nothing is read')

    await writeFile(join(real, 'src', 'deep', 'fresh.ts'), '')
    assert.deepEqual(await found('fresh'), { paths: ['src/deep/fresh.ts'], read: ['src/deep'] })
    await writeFile(join(real, 'fresh.md'), '')
    assert.deepEqual(await found('fresh'), { paths: ['fresh.md', 'src/deep/fresh.ts'], read: [''] })
    await rename(join(real, 'src', 'deep', 'fresh.ts'), join(real, 'src', 'deep', 'stale.ts'))
    assert.deepEqual((await found('fresh')).paths, ['fresh.md'])
    await rm(join(real, 'src', 'deep'), { recursive: true })
    assert.deepEqual((await found('stale')).paths, [])

    await mkdir(join(real, 'src', 'new'))
    await writeFile(join(real, 'src', 'new', 'fresh.log'), '')
    assert.deepEqual((await found('fresh')).paths, ['fresh.md'], 'ignored')
    await writeFile(join(real, 'src', '.gitignore'), '*.tmp\n')
    assert.deepEqual((await found('fresh')).paths, ['fresh.md', 'src/new/fresh.log'], 'an edited ignore file counts')
  } finally {
    clock.mockRestore()
  }
})

test('mention recency participates before the fifty-result cap', async () => {
  const root = await project('mention-recency')
  await Promise.all(
    Array.from({ length: 60 }, (_, index) => writeFile(join(root, `match-${String(index).padStart(2, '0')}.ts`), '')),
  )
  const result = await searchFiles(++sender, {
    rootPath: root,
    query: 'match',
    purpose: 'mention',
    limit: 50,
    recentAt: { 'match-59.ts': 100 },
  })
  assert.ok(result.ok)
  assert.equal(result.results.length, 50)
  assert.equal(result.results[0].name, 'match-59.ts')
  assert.equal(
    result.results.some((entry) => entry.name === 'match-49.ts'),
    false,
  )
})

test('the bundled ripgrep lists and greps a folder', async () => {
  binary.current = null
  const root = await project('ripgrep')

  const files = await searchFiles(++sender, { rootPath: root, query: 'app' })
  assert.equal(files.ok, true, files.ok ? '' : files.message)
  assert.equal(files.ok && files.engine, 'ripgrep')
  assert.deepEqual(relativeNames(root, files.ok ? files.results.map((entry) => entry.path) : []), [
    'src/app.ts',
    'src/deep/app.test.ts',
  ])
  const built = await searchFiles(++sender, { rootPath: root, query: 'build' })
  assert.deepEqual(relativeNames(root, built.ok ? built.results.map((entry) => entry.path) : []), ['src/build'])

  const content = await searchContent(++sender, { rootPath: root, query: 'needle' })
  assert.equal(content.ok, true, content.ok ? '' : content.message)
  assert.deepEqual(relativeNames(root, content.ok ? content.results.map((entry) => entry.path) : []), [
    'src/app.ts',
    'src/deep/app.test.ts',
  ])
})

test('without a ripgrep or git, file-name search walks the folder and text search says why it cannot run', async () => {
  binary.current = { ok: false, message: "Search can't run: ripgrep is missing from this install (/x/rg)." }
  binary.git = false
  const root = await project('walker')

  const files = await searchFiles(++sender, { rootPath: root, query: 'APP' })
  assert.equal(files.ok, true, files.ok ? '' : files.message)
  assert.equal(files.ok && files.engine, 'walker')
  assert.deepEqual(
    relativeNames(root, files.ok ? files.results.map((entry) => entry.path) : []),
    ['src/app.ts', 'src/deep/app.test.ts'],
    'hidden entries and the built-in excludes are skipped, as ripgrep skips them',
  )
  assert.equal(files.ok && files.results[0]?.name, 'app.ts', 'ranked the same way as a ripgrep listing')
  const built = await searchFiles(++sender, { rootPath: root, query: 'build' })
  assert.deepEqual(
    relativeNames(root, built.ok ? built.results.map((entry) => entry.path) : []),
    ['src/build'],
    'an excluded name skips a directory, not a file, exactly as the ripgrep test above lists it',
  )

  const content = await searchContent(++sender, { rootPath: root, query: 'needle' })
  assert.deepEqual(content, {
    ok: false,
    message: "Search can't run: ripgrep is missing from this install (/x/rg).",
    engine: 'ripgrep',
  })
  binary.git = true
})

test('without a ripgrep, git finds the same text at the same places, in a repository or not', async () => {
  const root = await project('git-grep')
  const write = async (path: string, text: string) => {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), text)
  }
  await write('src/odd: name é.ts', 'one\r\n  a needle, é needle\r\n')
  await write('.hidden', 'needle\n')
  await write('picture.bin', 'needle\0\0')
  await write('src/case.ts', 'NEEDLE\n')
  await write('ignored/file.ts', 'needle\n')
  await write('tracked-but-ignored.log', 'needle\n')
  await write('.gitignore', 'ignored/\n*.log\n')
  await write('inner/file.ts', 'needle in a repository of its own\n')
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' })
  const both = async (rootPath: string, query: string) => {
    const search = async () => {
      const found = await searchContent(++sender, { rootPath, query })
      assert.ok(found.ok, found.ok ? '' : found.message)
      return { engine: found.engine, results: found.results.sort((a, b) => a.path.localeCompare(b.path)) }
    }
    binary.current = null
    const ripgrep = await search()
    binary.current = { ok: false, message: 'none here' }
    const fallback = await search()
    assert.deepEqual([ripgrep.engine, fallback.engine], ['ripgrep', 'git'])
    assert.deepEqual(fallback.results, ripgrep.results)
    return relativeNames(
      rootPath,
      fallback.results.map((entry) => entry.path),
    )
  }

  git(join(root, 'inner'), 'init')
  git(root, 'init')
  git(root, 'add', '-f', 'tracked-but-ignored.log', 'src/app.ts')
  // A person's own git settings do not change what is printed.
  git(root, 'config', 'grep.fullName', 'true')
  git(root, 'config', 'grep.patternType', 'perl')
  git(root, 'config', 'color.ui', 'always')
  const everywhere = ['inner/file.ts', 'src/app.ts', 'src/deep/app.test.ts', 'src/odd: name é.ts']
  assert.deepEqual(await both(root, 'needle'), everywhere)
  assert.deepEqual(await both(join(root, 'src'), 'needle'), ['app.ts', 'deep/app.test.ts', 'odd: name é.ts'])
  assert.deepEqual(await both(root, '--needle'), [], 'a query that looks like an option is text')
  assert.deepEqual(await both(root, 'n..dle'), [], 'and one that looks like a pattern is too')

  await rm(join(root, '.git'), { recursive: true })
  await rm(join(root, '.gitignore'))
  await rm(join(root, 'ignored'), { recursive: true })
  await rm(join(root, 'tracked-but-ignored.log'))
  assert.deepEqual(await both(root, 'needle'), everywhere)
  binary.current = null
})

test('a match in a very long line is found at its place and sent as the part around it, not the whole line', async () => {
  const root = await project('long-line')
  // Longer than many reads of the search program's output, with more hits after the first.
  const lead = '"}},{\\"match\\":'.repeat(40_000)
  await writeFile(join(root, 'bundle.js'), `first\r\n${lead}lodestar😀${'x.lodestar;'.repeat(20_000)}\r\nlodestar\r\n`)
  for (const engine of ['ripgrep', 'git']) {
    binary.current = engine === 'git' ? { ok: false, message: 'none here' } : null
    const found = await searchContent(++sender, { rootPath: root, query: 'lodestar' })
    assert.ok(found.ok, found.ok ? '' : found.message)
    assert.equal(found.engine, engine)
    const [long, short] = found.results
    assert.equal(found.results.length, 2)
    assert.deepEqual([long.lineNumber, long.column, long.matchText], [2, lead.length + 1, 'lodestar'])
    assert.equal(long.lineText.length, 300)
    assert.ok(long.lineText.startsWith(`${lead.slice(-60)}lodestar😀x.lodestar;`), long.lineText)
    assert.deepEqual([short.lineNumber, short.lineText], [3, 'lodestar'], 'a short line is sent whole')
  }
  binary.current = null
})

test('a ripgrep that cannot be started is given up on: file names are walked, text is searched with git', async () => {
  const root = await project('unspawnable')
  // A path through a regular file, as a binary inside app.asar is to the OS.
  const archive = join(scratch, 'app.asar')
  await writeFile(archive, 'not a directory')
  binary.current = { ok: true, path: join(archive, 'rg') }

  const files = await searchFiles(++sender, { rootPath: root, query: 'app' })
  assert.equal(files.ok, true, files.ok ? '' : files.message)
  assert.equal(files.ok && files.engine, 'walker')
  assert.deepEqual(relativeNames(root, files.ok ? files.results.map((entry) => entry.path) : []), [
    'src/app.ts',
    'src/deep/app.test.ts',
  ])

  const content = await searchContent(++sender, { rootPath: root, query: 'needle' })
  assert.equal(content.ok && content.engine, 'git')
})
