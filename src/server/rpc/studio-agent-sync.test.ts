import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import { STUDIO_SCOPES, type StudioGrant } from '../../../packages/studio-protocol/src/public'
import { createStudioRpcRouter } from './studio-rpc-router'
import { createFakeBackend } from './studio-rpc.test-helper'
import { createStudioUploads } from './studio-uploads'

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

// A chat's container takes its desktop's setups from an upload that the
// desktop's owner connection staged as a file: a paired device is refused, the
// bytes reach the receiver once, and a server outside a container answers
// `unavailable`.
test('a container’s server writes the setups that its owner uploaded, and no one else’s', async () => {
  const uploads = createStudioUploads()
  cleanups.push(() => uploads.close())
  const received: string[] = []
  const router = createStudioRpcRouter({
    backend: createFakeBackend(),
    info: () => ({}) as never,
    uploads,
    containerSetups: {
      receive: async (bytes) => {
        received.push(bytes.toString('utf8'))
        return bytes.toString('utf8') === 'setups' ? { applied: ['setup:codex'], failed: [] } : null
      },
    },
  })
  cleanups.push(() => router.close())
  const bare = createStudioRpcRouter({ backend: createFakeBackend(), info: () => ({}) as never, uploads })
  cleanups.push(() => bare.close())
  const grant = (clientId: string, owner: boolean): StudioGrant => ({
    clientId,
    name: clientId,
    owner,
    scopes: [...STUDIO_SCOPES],
    ceiling: 'bypass',
  })
  const owner = grant('owner', true)
  const context = { connectionId: 'c1', slot: 1, ownWindow: false }
  const handle = (on: typeof router, asking: StudioGrant, method: string, params: unknown) =>
    on.handle(asking, method as never, params as never, context) as Promise<{
      ok: boolean
      result?: any
      error?: { code: string }
    }>
  const stage = async (text: string) => {
    const begun = await handle(router, owner, 'uploads.begin', {
      mediaType: 'application/json',
      byteLength: text.length,
      purpose: 'file',
    })
    const uploadId = begun.result.uploadId as string
    await handle(router, owner, 'uploads.append', {
      uploadId,
      offset: 0,
      dataBase64: Buffer.from(text).toString('base64'),
    })
    return uploadId
  }
  const code = (answer: { ok: boolean; error?: { code: string } }) => (answer.ok ? 'ok' : answer.error!.code)

  const uploadId = await stage('setups')
  assert.equal(
    code(await handle(router, grant('paired', false), 'agentSync.receiveSetups', { commandId: 'p', uploadId })),
    'owner_required',
  )
  const written = await handle(router, owner, 'agentSync.receiveSetups', { commandId: 'c', uploadId })
  assert.deepEqual(written.result, { applied: ['setup:codex'], failed: [] })
  // A retry is answered with the first answer, and the bytes are not written twice.
  assert.deepEqual((await handle(router, owner, 'agentSync.receiveSetups', { commandId: 'c', uploadId })).result, {
    applied: ['setup:codex'],
    failed: [],
  })
  assert.deepEqual(received, ['setups'])
  const other = await stage('something else')
  assert.equal(
    code(await handle(router, owner, 'agentSync.receiveSetups', { commandId: 'd', uploadId: other })),
    'invalid_params',
  )
  assert.equal(code(await handle(bare, owner, 'agentSync.receiveSetups', { commandId: 'e', uploadId })), 'unavailable')
})
