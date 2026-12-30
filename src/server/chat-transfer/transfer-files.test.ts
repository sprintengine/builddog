import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'

import { STUDIO_CHAT_TRANSFER_MAX_BYTES } from '../../../packages/studio-protocol/src/public'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { packFiles } from './transfer-files'
import { readTransferPackage, writeTransferPackage, type TransferManifest } from './transfer-package'

const MB = 1024 * 1024
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'transfer-files-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

/** A file of a size that takes no room on the disk. */
async function sized(name: string, bytes: number): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, '')
  await truncate(path, bytes)
  return path
}
const message = (seq: number, ...paths: string[]) =>
  ({
    id: `e${seq}`,
    seq,
    createdAt: seq,
    workspaceId: 'w',
    agentId: 'a',
    sessionId: 's',
    providerId: 'claude-agent',
    modelId: 'model',
    type: 'user_message',
    payload: { turnId: `t${seq}`, text: 'Read this', files: paths.map((path) => ({ path })) },
  }) as unknown as ConversationEvent
const manifestOf = (files: TransferManifest['files']): TransferManifest => ({
  version: 1,
  chat: { title: 'Fix it', providerId: 'claude-agent', modelId: 'model' },
  work: { branch: null, tip: 'a'.repeat(40), snapshot: 'b'.repeat(40), tree: 'c'.repeat(40) },
  subfolder: '',
  events: [],
  attachments: {},
  surfaces: [],
  pullRequests: [],
  files,
  inWork: [],
})

test('the newest files go first, up to 100 MB in all', async () => {
  const paths: string[] = []
  for (let index = 0; index < 5; index++) paths.push(await sized(`${index}.bin`, 24 * MB))
  const small = await sized('small.bin', 3 * MB)
  const outFile = join(dir, 'out')
  const packed = await packFiles({
    events: [message(1, small), ...paths.map((path, index) => message(index + 2, path))],
    root: dir,
    tree: 'none',
    outFile,
  })
  // The oldest of the large ones does not fit, and the small one from before it does.
  assert.deepEqual(
    packed.files.map(({ path }) => path),
    [...paths.slice(1).reverse(), small],
  )
  assert.equal((await stat(outFile)).size, 99 * MB)
})

test('a package that would be too large leaves files out, not the chat', async () => {
  const attached = await sized('attached', 60 * MB)
  const bundle = await sized('bundle', STUDIO_CHAT_TRANSFER_MAX_BYTES - 45 * MB)
  const out = join(dir, 'package')
  const files = ['/new', '/older', '/oldest'].map((path) => ({ path, bytes: 20 * MB }))
  const bytes = await writeTransferPackage(out, manifestOf(files), attached, bundle)
  assert.ok(bytes <= STUDIO_CHAT_TRANSFER_MAX_BYTES)
  assert.equal((await stat(out)).size, bytes)
  const unpacked = join(dir, 'unpacked')
  const { manifest } = await readTransferPackage(out, unpacked)
  assert.deepEqual(manifest.files, files.slice(0, 2))
  assert.equal((await stat(unpacked)).size, (await stat(bundle)).size)
})

test('a package that ends before its files do is refused', async () => {
  const out = join(dir, 'package')
  const bundle = await sized('bundle', 0)
  const bytes = await writeTransferPackage(out, manifestOf([{ path: '/a', bytes: 10 }]), await sized('a', 10), bundle)
  await truncate(out, bytes - 1)
  await assert.rejects(readTransferPackage(out, join(dir, 'unpacked')), /could not be read/u)
})
