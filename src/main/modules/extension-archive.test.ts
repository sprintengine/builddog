import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, test } from 'vitest'

import { extensionManifest, writeExtensionFolder } from '../../../tests/extension-folder'
import { keepTestApprovalsIn } from '../../../tests/studio-database'
import { buildTar } from '../hosts/wsl-install'
import { packExtensionFolder, unpackExtensionArchive } from './extension-archive'
import { createModuleLifecycle, EXTENSION_UPLOADS_FOLDER } from './module-lifecycle'
import { createModuleRegistryMirror } from './registry-mirror'
import { NO_EXTENSION_RUN } from './third-party-module-view'

// An extension's folder sent over the connection: a gzip-compressed tar that
// a server unpacks into a fresh folder of its own, refusing anything that is
// not a file or a folder inside it and anything past the limits, and then
// installs as it installs a folder, so that the fingerprint that it works out
// is the one that the same folder gets.

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'extension-archive-'))
  dirs.push(dir)
  return dir
}

const LIMITS = { archiveBytes: 64 * 1024, unpackedBytes: 16 * 1024, entries: 8 }

/** A tar entry of `type` at `path`, with its checksum worked out again after the type changes. */
function entry(path: string, type: string, data = Buffer.alloc(0)): Buffer {
  const tar = buildTar([{ path, data }])
  // buildTar writes the folders above the file first: the file's header is the last before its data.
  const at = tar.length - 1024 - Math.ceil(data.length / 512) * 512 - 512
  const header = tar.subarray(at, at + 512)
  header.write(type, 156, 1, 'ascii')
  header.write('        ', 148, 8, 'ascii')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return tar
}

async function refused(archive: Buffer, pattern: RegExp, limits = LIMITS): Promise<void> {
  const answer = await unpackExtensionArchive(archive, scratch(), limits)
  assert.equal(answer.ok, false, JSON.stringify(answer))
  assert.match(answer.ok ? '' : answer.message, pattern)
}

test('a folder packed and unpacked is the same files, an executable still one, and nothing else', async () => {
  const source = writeExtensionFolder(join(scratch(), 'tasks'), {
    files: { 'dist/main.cjs': 'exports.activate = () => {}\n', 'bin/serve.sh': '#!/bin/sh\n' },
  })
  chmodSync(join(source, 'bin', 'serve.sh'), 0o755)
  const into = scratch()
  const answer = await unpackExtensionArchive(await packExtensionFolder(source), into)
  assert.deepEqual(answer, { ok: true, files: 3, bytes: answer.ok ? answer.bytes : 0 })
  assert.deepEqual(readdirSync(into).sort(), ['bin', 'dist', 'extension.json'])
  assert.equal(readFileSync(join(into, 'dist', 'main.cjs'), 'utf8'), 'exports.activate = () => {}\n')
  assert.notEqual(statSync(join(into, 'bin', 'serve.sh')).mode & 0o111, 0)
  assert.equal(statSync(join(into, 'dist', 'main.cjs')).mode & 0o111, 0)
})

test('an archive past a limit is refused in words: its size, its unpacked size and its number of entries', async () => {
  const big = Buffer.alloc(LIMITS.archiveBytes + 1)
  await refused(big, /larger than/u)
  // Zeros compress to almost nothing, and unpack past the limit.
  await refused(
    gzipSync(buildTar([{ path: 'extension.json', data: Buffer.alloc(LIMITS.unpackedBytes + 1) }])),
    /more than/u,
  )
  const many = Array.from({ length: LIMITS.entries + 1 }, (_, index) => ({ path: `f${index}`, data: Buffer.from('x') }))
  await refused(gzipSync(buildTar(many)), /more than 8 files and folders/u)
  await refused(Buffer.from('not an archive'), /not a gzip-compressed tar/u)
})

test('a path that escapes the folder, a link, a device and a path given twice are each refused', async () => {
  await refused(gzipSync(buildTar([{ path: '../outside', data: Buffer.from('x') }])), /outside the extension/u)
  await refused(gzipSync(buildTar([{ path: 'a/../../outside', data: Buffer.from('x') }])), /outside the extension/u)
  await refused(gzipSync(buildTar([{ path: '/etc/outside', data: Buffer.from('x') }])), /outside the extension/u)
  await refused(gzipSync(entry('dist/link', '2')), /is a link, a device/u)
  await refused(gzipSync(entry('dist/hard', '1')), /is a link, a device/u)
  await refused(gzipSync(entry('dist/device', '3')), /is a link, a device/u)
  const once = buildTar([{ path: 'twice', data: Buffer.from('a') }])
  const twice = Buffer.concat([once.subarray(0, once.length - 1024), once])
  await refused(gzipSync(twice), /twice/u)
  // Nothing was written outside the folders that the refusals were given.
  assert.equal(existsSync(join(tmpdir(), 'outside')), false)
})

function lifecycleOver(dataDir: string) {
  keepTestApprovalsIn(dataDir)
  return createModuleLifecycle({
    dataDir,
    moduleRoot: () => join(dataDir, 'installed-extensions'),
    view: () => null,
    applyEnablement: async () => ({ ok: true }),
    changed: () => undefined,
    run: () => NO_EXTENSION_RUN,
    registry: createModuleRegistryMirror(),
  })
}

test('an archive installs exactly as the same folder does, and the folder that it was unpacked into is gone either way', async () => {
  const source = writeExtensionFolder(join(scratch(), 'tasks'), { manifest: extensionManifest({ id: 'tasks' }) })
  const byFolder = lifecycleOver(scratch())
  const folderInstall = await byFolder.install(source)
  assert.equal(folderInstall.ok, true, JSON.stringify(folderInstall))

  const dataDir = scratch()
  const bySending = lifecycleOver(dataDir)
  const sent = await bySending.installArchive(await packExtensionFolder(source))
  assert.equal(sent.ok, true, JSON.stringify(sent))
  assert.deepEqual(sent, folderInstall, 'the same key, the same approval to ask for and the same fingerprint')
  assert.equal(sent.ok && sent.approval.state, 'pending')
  assert.deepEqual(readdirSync(join(dataDir, EXTENSION_UPLOADS_FOLDER)), [])

  const refusal = await bySending.installArchive(gzipSync(entry('dist/link', '2')))
  assert.equal(refusal.ok, false)
  assert.deepEqual(readdirSync(join(dataDir, EXTENSION_UPLOADS_FOLDER)), [])
  // An archive that unpacks but holds no extension is the folder install's own refusal.
  const empty = await bySending.installArchive(gzipSync(buildTar([{ path: 'readme.md', data: Buffer.from('hi') }])))
  assert.equal(empty.ok, false)
  assert.deepEqual(readdirSync(join(dataDir, EXTENSION_UPLOADS_FOLDER)), [])
})
