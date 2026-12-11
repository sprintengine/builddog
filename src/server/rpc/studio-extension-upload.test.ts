import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import {
  STUDIO_EXTENSION_ARCHIVE_LIMITS,
  STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE,
  STUDIO_SCOPES,
  type StudioGrant,
} from '../../../packages/studio-protocol/src/public'
import { createStudioRpcRouter } from './studio-rpc-router'
import { createFakeBackend } from './studio-rpc.test-helper'
import { createStudioUploads } from './studio-uploads'

// An extension's folder that its owner sends over the connection
// (`extension-upload`): staged with `uploads.*` as `purpose: 'extension'`, and
// spent by `extension.install { uploadId }`. Both are the owner's alone, as
// installing from a path is: a paired device that holds every scope, an embed
// and every other connection that is not an owner's are refused, at the
// upload and at the install. The bytes reach the lifecycle whole, once, and
// are let go of after the install is answered.

const disposers: Array<() => unknown> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

function setup() {
  const archives: Buffer[] = []
  const uploads = createStudioUploads()
  disposers.push(() => uploads.close())
  const router = createStudioRpcRouter({
    backend: createFakeBackend(),
    info: () => ({}) as never,
    uploads,
    modules: {
      lifecycle: () => ({
        installArchive: async (archive: Buffer) => {
          archives.push(archive)
          return { ok: true, moduleId: 'local.tasks', approval: { state: 'not-needed' }, strippedLinks: [] }
        },
        install: async () => ({ ok: false, message: 'not this way' }),
      }),
    } as never,
  })
  disposers.push(() => router.close())
  const context = { connectionId: 'c1', slot: 1, ownWindow: false }
  const grant = (clientId: string, owner: boolean, scopes: StudioGrant['scopes']): StudioGrant => ({
    clientId,
    name: clientId,
    owner,
    scopes,
    ceiling: 'bypass',
  })
  const handle = (asking: StudioGrant, method: string, params: unknown) =>
    router.handle(asking, method as never, params as never, context) as Promise<{
      ok: boolean
      result?: any
      error?: { code: string; message: string }
    }>
  return {
    archives,
    handle,
    owner: grant('owner', true, [...STUDIO_SCOPES]),
    paired: grant('paired-desktop', false, [...STUDIO_SCOPES]),
    embed: grant('embed', false, ['conversation:read']),
  }
}

const code = (answer: { ok: boolean; error?: { code: string } }) => (answer.ok ? 'ok' : answer.error!.code)

async function stage(handle: ReturnType<typeof setup>['handle'], asking: StudioGrant, bytes: Buffer) {
  const begun = await handle(asking, 'uploads.begin', {
    mediaType: STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE,
    byteLength: bytes.length,
    purpose: 'extension',
  })
  assert.equal(code(begun), 'ok', JSON.stringify(begun))
  const uploadId = begun.result.uploadId as string
  const appended = await handle(asking, 'uploads.append', { uploadId, offset: 0, dataBase64: bytes.toString('base64') })
  assert.equal(code(appended), 'ok', JSON.stringify(appended))
  return uploadId
}

test('only the owner stages an extension’s archive and installs it; a paired device and an embed are refused both', async () => {
  const { handle, owner, paired, embed, archives } = setup()
  const begin = { mediaType: STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE, byteLength: 10, purpose: 'extension' }
  assert.equal(code(await handle(paired, 'uploads.begin', begin)), 'owner_required')
  assert.equal(code(await handle(embed, 'uploads.begin', begin)), 'scope_required')
  // An upload that is not an extension's, or not this client's, installs nothing.
  const picture = await handle(paired, 'uploads.begin', { mediaType: 'image/png', byteLength: 3 })
  const pictureId = picture.result.uploadId as string
  await handle(paired, 'uploads.append', { uploadId: pictureId, offset: 0, dataBase64: 'AAAA' })
  for (const asking of [paired, embed])
    assert.equal(
      code(await handle(asking, 'extension.install', { uploadId: pictureId, commandId: `i-${asking.clientId}` })),
      'owner_required',
    )

  const bytes = Buffer.from('the archive')
  const uploadId = await stage(handle, owner, bytes)
  const installed = await handle(owner, 'extension.install', { uploadId, commandId: 'install-1' })
  assert.deepEqual(installed.result, {
    ok: true,
    moduleId: 'local.tasks',
    approval: { state: 'not-needed' },
    strippedLinks: [],
  })
  assert.deepEqual(archives, [bytes])
  // A repeat under the same command id is answered as the first, and installs nothing again.
  assert.deepEqual(
    (await handle(owner, 'extension.install', { uploadId, commandId: 'install-1' })).result,
    installed.result,
  )
  assert.equal(archives.length, 1)
  // Spent: a second install that names it is told so, in words.
  const again = await handle(owner, 'extension.install', { uploadId, commandId: 'install-2' })
  assert.equal(again.result.ok, false)
  // The owner's own picture is not an extension.
  const own = await handle(owner, 'uploads.begin', { mediaType: 'image/png', byteLength: 3 })
  await handle(owner, 'uploads.append', { uploadId: own.result.uploadId, offset: 0, dataBase64: 'AAAA' })
  const notAnArchive = await handle(owner, 'extension.install', {
    uploadId: own.result.uploadId,
    commandId: 'install-3',
  })
  assert.equal(notAnArchive.result.ok, false)
  assert.equal(archives.length, 1)
})

test('an archive larger than one install may carry is refused before a byte of it is staged', async () => {
  const { handle, owner } = setup()
  const tooLarge = await handle(owner, 'uploads.begin', {
    mediaType: STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE,
    byteLength: STUDIO_EXTENSION_ARCHIVE_LIMITS.archiveBytes + 1,
    purpose: 'extension',
  })
  assert.equal(code(tooLarge), 'too_large')
  assert.match(tooLarge.error!.message, /at most 32 MB/u)
})
