import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { buildInstallArchive, serverTreeCarriesPty, serverTreeDigest, terminalsNote } from './ssh-install'

// An SSH machine is sent the terminal module for its own kind of machine,
// where its server loads it from, and no other's. One that the tree has no
// build for is sent none, and its notes say that its terminals can't open.

let scratch = ''
let tree = ''

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'se-ssh-install-'))
  tree = join(scratch, 'tree')
  const file = (path: string, text = path) => {
    mkdirSync(dirname(join(tree, path)), { recursive: true })
    writeFileSync(join(tree, path), text)
  }
  file('server.cjs')
  file('build.json')
  for (const target of ['linux-x64', 'darwin-arm64']) {
    file(`pty/${target}/package.json`)
    file(`pty/${target}/lib/index.js`)
    file(`pty/${target}/prebuilds/${target}/pty.node`)
  }
  file('pty/darwin-arm64/prebuilds/darwin-arm64/spawn-helper')
})
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Each file of the archive as `mode path`, sorted. */
async function entriesOf(target?: 'linux-x64' | 'linux-arm64' | 'darwin-arm64'): Promise<string[]> {
  const archive = await buildInstallArchive({ node: null, server: { dir: tree, version: '1.2.3', target } })
  const at = join(scratch, 'archive.tgz')
  writeFileSync(at, archive.tarGz)
  return execFileSync('tar', ['-tvzf', at], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => {
      const fields = line.trim().split(/\s+/u)
      return `${fields[0]} ${fields.at(-1)}`
    })
    .filter((entry) => entry.startsWith('-'))
    .sort()
}

test("a Linux machine is sent its own terminal module as the server's node-pty, and no other", async () => {
  assert.deepEqual(await entriesOf('linux-x64'), [
    '-rw------- server-1.2.3/build.json',
    '-rw------- server-1.2.3/node_modules/node-pty/lib/index.js',
    '-rw------- server-1.2.3/node_modules/node-pty/package.json',
    '-rw------- server-1.2.3/node_modules/node-pty/prebuilds/linux-x64/pty.node',
    '-rw------- server-1.2.3/server.cjs',
  ])
})

test('a Mac is sent its helper as a program that runs', async () => {
  const entries = await entriesOf('darwin-arm64')
  assert.ok(entries.includes('-rwx------ server-1.2.3/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper'))
  assert.ok(!entries.some((entry) => entry.includes('linux-x64')))
})

test('a machine that the tree has no build for is sent none, and its notes say why', async () => {
  assert.deepEqual(await entriesOf('linux-arm64'), [
    '-rw------- server-1.2.3/build.json',
    '-rw------- server-1.2.3/server.cjs',
  ])
  assert.equal(await serverTreeCarriesPty(tree, 'linux-arm64'), false)
  assert.equal(
    terminalsNote({ label: 'build-box', target: 'linux-arm64', carried: false, libc: 'glibc-2.39' }),
    "Terminals can't open on build-box: this copy of BuildDog doesn't support terminals on its kind of machine.",
  )
})

test("a Linux machine whose glibc is older than the build's is told so; a Mac and a newer glibc are not", async () => {
  assert.equal(await serverTreeCarriesPty(tree, 'linux-x64'), true)
  const note = (libc: string, target: 'linux-x64' | 'darwin-arm64' = 'linux-x64') =>
    terminalsNote({ label: 'build-box', target, carried: true, libc })
  assert.equal(note('glibc-2.31'), "Terminals can't open on build-box: its glibc is 2.31, and they need 2.34 or later.")
  assert.equal(note('glibc-2.34'), null)
  assert.equal(note('glibc-2.39'), null)
  assert.equal(note('darwin-15.2', 'darwin-arm64'), null)
})

test("the tree's digest leaves out its terminal modules, which signing a Mac copy rewrites", () => {
  const before = serverTreeDigest(tree)
  writeFileSync(join(tree, 'pty/darwin-arm64/prebuilds/darwin-arm64/pty.node'), 'signed')
  assert.equal(serverTreeDigest(tree), before)
  writeFileSync(join(tree, 'server.cjs'), 'changed')
  assert.notEqual(serverTreeDigest(tree), before)
})
